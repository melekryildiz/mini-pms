import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, type EntityManager } from 'typeorm';
import type {
  AlarmRow,
  AlarmAction,
  AlarmCommandResult,
  LimitExceededEvent,
} from './alarm.types';

import { resolveAlarmTransition } from './alarm-state-machine';

const ALARM_EVENT_TOPIC = 'mpms.alarm.event';

@Injectable()
export class AlarmsService {
  constructor(
    @InjectDataSource()
    private readonly dataSource: DataSource,
  ) {}

  // Kafka Consumer tarafından çağrılacak ana metot.
  //
  // Consumer mesajı doğruladıktan sonra bu metoda iletir.

  async consumeLimitExceeded(event: LimitExceededEvent): Promise<void> {
    // Callback içerisindeki bütün işlemler başarılı
    // olursa COMMIT gerçekleştirir.
    //
    // Herhangi bir hata fırlatılırsa ROLLBACK yapar.

    await this.dataSource.transaction(async (manager) => {
      const isNewEvent = await this.registerEvent(manager, event.eventId);

      if (!isNewEvent) {
        return;
      }

      // Aynı birim ve alarm türü için aktif kayıt varsa
      // mevcut alarmın sayacını artır.
      //
      // Aktif alarm yoksa yeni OPEN alarm oluştur.

      const alarm = await this.upsertAlarm(manager, event);

      // Yeni alarm oluşturulduğunda occurrence_count
      // değeri her zaman 1 olur.
      //
      // Mevcut alarm güncellendiğinde sayaç en az 2 olur.
      //
      // Bu kurala dayanarak yalnızca yeni alarm
      // açılışında outbox kaydı oluşturuyoruz.

      if (alarm.occurrence_count === 1) {
        await this.enqueueAlarmEvent(manager, alarm);
      }

      // Callback başarıyla tamamlandığında
      // TypeORM transaction'ı commit eder.
    });
  }

  // Kafka olayını daha önce işleyip işlemediğimizi
  // PostgreSQL Primary Key üzerinden belirliyoruz.

  private async registerEvent(
    manager: EntityManager,
    eventId: string,
  ): Promise<boolean> {
    const insertedEvents = await manager.query<{ event_id: string }[]>(
      `
        INSERT INTO mini_pms.alarm_processed_event (
          event_id
        )

        VALUES ($1::uuid)

        ON CONFLICT (event_id)
        DO NOTHING

        RETURNING event_id
      `,
      [
        // SQL sorgusundaki $1 parametresi.
        eventId,
      ],
    );

    // RETURNING sonucunda satır varsa
    // kayıt başarıyla eklenmiştir.

    return insertedEvents.length > 0;
  }

  // Aynı organizasyon birimi ve alarm türü için
  // yalnızca bir aktif alarm bulunmasını sağlarız.

  private async upsertAlarm(
    manager: EntityManager,
    event: LimitExceededEvent,
  ): Promise<AlarmRow> {
    const [alarm] = await manager.query<AlarmRow[]>(
      `
        INSERT INTO mini_pms.alarm AS a (

          organization_unit_id,
          alarm_type,
          limit_exceedance_id,
          status,
          occurrence_count

        )

        VALUES (

          $1::bigint,
          $2,
          $3::bigint,
          'OPEN',
          1

        )

        -- Aynı birim ve alarm türü için
        -- aktif bir alarm bulunuyorsa
        -- mevcut kaydı güncelle.

        ON CONFLICT (
          organization_unit_id,
          alarm_type
        )

        WHERE status IN (
          'OPEN',
          'ACKNOWLEDGED'
        )

        DO UPDATE SET

          -- Sayacı doğrudan PostgreSQL içerisinde
          -- atomik olarak artır.
          occurrence_count = a.occurrence_count + 1,

          -- Son görülme zamanının geriye
          -- gitmesini engelle.
          last_seen_at = GREATEST(
            a.last_seen_at,
            statement_timestamp()
          )

        -- Oluşturulan veya güncellenen
        -- alarmın bütün kolonlarını döndür.
        RETURNING *
      `,
      [
        // $1 -> organization_unit_id
        event.unitId,

        // $2 -> alarm_type
        event.limitType,

        // $3 -> limit_exceedance_id
        event.exceedanceId,
      ],
    );

    // Beklenmedik şekilde kayıt dönmezse
    // transaction'ın geri alınmasını sağla.

    if (!alarm) {
      throw new Error('Alarm upsert did not return a record');
    }

    return alarm;
  }

  // Alarm olayını Kafka'ya gönderilmek üzere
  // event_outbox tablosuna kaydediyoruz.
  //
  // Bu kayıt alarm değişikliği ile aynı
  // transaction içerisinde oluşturulur.

  private async enqueueAlarmEvent(
    manager: EntityManager,
    alarm: AlarmRow,
  ): Promise<void> {
    // Kafka üzerinden gönderilecek
    // alarm mesajının içeriğini hazırlıyoruz.

    const payload = {
      // Alarmın benzersiz kimliği.
      alarmId: alarm.id,

      // Alarmın ait olduğu organizasyon birimi.
      unitId: alarm.organization_unit_id,

      // Alarmın türü.
      alarmType: alarm.alarm_type,

      // Alarmın güncel durumu.
      status: alarm.status,

      // Toplam aşım sayısı.
      occurrenceCount: alarm.occurrence_count,

      // Alarmın ilk görülme zamanı.
      firstSeenAt: alarm.first_seen_at,

      // Alarmın son görülme zamanı.
      lastSeenAt: alarm.last_seen_at,

      // Onay bilgileri.
      acknowledgedAt: alarm.acknowledged_at,

      acknowledgedBy: alarm.acknowledged_by,

      // Kapatma bilgileri.
      closedAt: alarm.closed_at,

      closedBy: alarm.closed_by,
    };

    // Gönderilecek mesajı merkezi outbox
    // tablosuna ekliyoruz.

    await manager.query(
      `
        INSERT INTO mini_pms.event_outbox (

          event_id,
          destination,
          message_key,
          payload

        )

        VALUES (

          -- Alarm olayı için yeni ve benzersiz UUID.
          gen_random_uuid(),

          -- Kafka topic adı.
          $1,

          -- Kafka mesaj anahtarı.
          $2,

          -- JSON mesaj içeriği.
          $3::jsonb

        )
      `,
      [
        // $1 -> mpms.alarm.event
        ALARM_EVENT_TOPIC,

        // $2 -> Kafka mesaj anahtarı olarak unitId
        alarm.organization_unit_id,

        // $3 -> JSONB olarak kaydedilecek mesaj
        JSON.stringify(payload),
      ],
    );
  }

  // Operatörün alarmı gördüğünü bildirmesini sağlar.

  async acknowledge(id: string, username: string): Promise<AlarmCommandResult> {
    // Ortak durum değiştirme metodumuzu
    // ACK işlemiyle çağırıyoruz.

    return this.transitionAlarm(id, 'ACK', username);
  }

  // Operatörün alarmı kapatmasını sağlar.

  async close(id: string, username: string): Promise<AlarmCommandResult> {
    return this.transitionAlarm(id, 'CLOSE', username);
  }

  // Belirtilen kimliğe sahip alarmı veritabanından alır.
  //
  // Bu metot transaction içerisinden çağrılacağı için
  // aynı EntityManager nesnesini parametre olarak alır.

  private async findAlarmById(
    manager: EntityManager,
    id: string,
  ): Promise<AlarmRow | null> {
    // Sorgudan dönen dizinin ilk kaydını alıyoruz.

    const [alarm] = await manager.query<AlarmRow[]>(
      `
      SELECT *

      FROM mini_pms.alarm

      WHERE id = $1::bigint
    `,
      [
        // SQL sorgusundaki $1 parametresi.
        id,
      ],
    );

    return alarm ?? null;
  }

  // Alarmın durumunu yalnızca veritabanındaki mevcut
  // durum hâlâ beklediğimiz durumdaysa değiştirir.

  private async updateAlarmStatus(
    manager: EntityManager,
    currentAlarm: AlarmRow,
    nextStatus: 'ACKNOWLEDGED' | 'CLOSED',
    username: string,
  ): Promise<AlarmRow | null> {
    //audit fields bir işlemi kim yaptığını ve ne zaman yaptığını kaydetmekyi sağlar.
    const auditFields =
      nextStatus === 'ACKNOWLEDGED'
        ? `
          acknowledged_at = statement_timestamp(),
          acknowledged_by = $3
        `
        : `
          closed_at = statement_timestamp(),
          closed_by = $3
        `;

    const [updatedAlarm] = await manager.query<AlarmRow[]>(
      `
      WITH updated_alarm AS (

        UPDATE mini_pms.alarm

        SET

          -- State Machine'in belirlediği yeni durum.
          status = $2,

          -- ACK veya CLOSE denetim alanları.
          ${auditFields}

        WHERE id = $1::bigint

          -- Eşzamanlılık kontrolü.
          --
          -- Alarmı okuduğumuz andaki durum
          -- hâlâ geçerliyse güncelle.
          AND status = $4

        -- Güncellenen alarmın bütün kolonlarını döndür.
        RETURNING *

      )

      SELECT *
      FROM updated_alarm
    `,
      [currentAlarm.id, nextStatus, username, currentAlarm.status],
    );

    // Güncelleme başarılıysa yeni kayıt döner.
    //
    // Durum başka bir işlem tarafından değiştirilmişse
    // UPDATE sıfır satır etkiler ve null döner.

    return updatedAlarm ?? null;
  }

  // ACK ve CLOSE işlemlerinin ortak iş mantığını yönetir.

  private async transitionAlarm(
    id: string,
    action: AlarmAction,
    username: string,
  ): Promise<AlarmCommandResult> {
    // Durum değişikliğini ve outbox kaydını
    // aynı transaction içerisinde gerçekleştiriyoruz.

    return this.dataSource.transaction<AlarmCommandResult>(async (manager) => {
      const alarm = await this.findAlarmById(manager, id);

      if (!alarm) {
        return {
          kind: 'NOT_FOUND',
        };
      }

      const transition = resolveAlarmTransition(alarm.status, action);

      if (transition.kind === 'INVALID') {
        return {
          kind: 'INVALID_TRANSITION',
        };
      }

      if (transition.kind === 'NO_CHANGE') {
        return {
          kind: 'SUCCESS',
          alarm,
        };
      }

      const updatedAlarm = await this.updateAlarmStatus(
        manager,
        alarm,
        transition.nextStatus,
        username,
      );

      // UPDATE hiçbir satırı güncellemediyse
      // başka bir işlem alarmın durumunu
      // bizden önce değiştirmiş olabilir.

      if (!updatedAlarm) {
        // Veritabanındaki güncel durumu tekrar oku.

        const currentAlarm = await this.findAlarmById(manager, id);

        // Alarm artık bulunamıyorsa 404 sonucu döndür.

        if (!currentAlarm) {
          return {
            kind: 'NOT_FOUND',
          };
        }

        // Güncel durum üzerinden iş kuralını
        // yeniden değerlendiriyoruz.

        const currentTransition = resolveAlarmTransition(
          currentAlarm.status,
          action,
        );

        // Başka bir istek aynı işlemi
        // başarıyla tamamlamışsa mevcut kaydı döndür.

        if (currentTransition.kind === 'NO_CHANGE') {
          return {
            kind: 'SUCCESS',
            alarm: currentAlarm,
          };
        }

        // Güncel durum artık istenen işleme
        // izin vermiyorsa geçersiz geçiş sonucu döndür.

        return {
          kind: 'INVALID_TRANSITION',
        };
      }

      // Outbox işlemi başarısız olursa alarm
      // güncellemesi de rollback edilecek.

      await this.enqueueAlarmEvent(manager, updatedAlarm);

      return {
        kind: 'SUCCESS',
        alarm: updatedAlarm,
      };

      // Callback başarıyla tamamlandığında
      // TypeORM transaction'ı commit eder.
    });
  }

  // Gateway birim kapsamını doğrulanmış JWT'den oluşturur. null yalnızca admin içindir.
  async list(unitIds: string[] | null, status: string | null, page: number) {
    return this.dataSource.query(
      `
      SELECT a.id, a.organization_unit_id AS "unitId", u.name AS "unitName",
             a.alarm_type AS "alarmType", a.status, a.occurrence_count AS "occurrenceCount",
             a.last_seen_at AS "lastSeenAt", count(*) OVER()::int AS total
      FROM mini_pms.alarm a JOIN mini_pms.organization_unit u ON u.id=a.organization_unit_id
      WHERE ($1::bigint[] IS NULL OR u.id=ANY($1)) AND ($2::text IS NULL OR a.status=$2)
      ORDER BY a.last_seen_at DESC,a.id DESC LIMIT 20 OFFSET $3`,
      [unitIds, status, (page - 1) * 20],
    );
  }

  async overview(unitIds: string[] | null) {
    // Tekrarlayan açık alarm kritik, ilk oluşum uyarı kabul edilir.
    const [summary] = await this.dataSource.query(
      `
      SELECT count(*) FILTER (WHERE occurrence_count > 1)::int AS critical,
             count(*) FILTER (WHERE occurrence_count = 1)::int AS warning
      FROM mini_pms.alarm WHERE status='OPEN'
        AND ($1::bigint[] IS NULL OR organization_unit_id=ANY($1))`,
      [unitIds],
    );
    // 15 dakikalık periyodun bitişinden itibaren 30 dakika.
    const [meters] = await this.dataSource.query(
      `
      SELECT count(*)::int AS offline FROM mini_pms.device d
      WHERE d.is_active AND NOT d.is_deleted AND ($1::bigint[] IS NULL OR d.organization_unit_id=ANY($1))
        AND NOT EXISTS (SELECT 1 FROM mini_pms."interval" i
          WHERE i.device_id=d.id AND i.period_start > now()-interval '45 minutes')`,
      [unitIds],
    );
    const latest = await this.dataSource.query(
      `
      SELECT e.id,u.name AS "unitName",e.limit_type AS "alarmType",e.period_start AS "lastSeenAt",
        e.actual_value AS actual,e.limit_value AS threshold
      FROM mini_pms.limit_exceedance e JOIN mini_pms.organization_unit u ON u.id=e.organization_unit_id
      WHERE ($1::bigint[] IS NULL OR u.id=ANY($1)) ORDER BY e.period_start DESC,e.id DESC LIMIT 5`,
      [unitIds],
    );
    return { ...summary, ...meters, latest };
  }
}
