import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { randomUUID } from 'node:crypto';

import { CalculationJobEntity } from './entities/calculation-job.entity.js';

const PERIOD_MS = 15 * 60 * 1000;
const MAX_BIGINT = 9223372036854775807n;
export interface RecalculateUnitMonthResult {
  unitId: string;
  month: string;
  requestedPeriods: number;
  queuedPeriods: number;
  alreadyPendingOrRunning: number;
}

@Injectable()
export class CalculationJobsService {
  constructor(
    @InjectRepository(CalculationJobEntity)
    private readonly repository: Repository<CalculationJobEntity>,
  ) {}

  async createForPeriod(
    cronDefinitionId: string,
    unitIds: string[],
    periodStart: Date,
  ): Promise<string[]> {
    this.validateId(cronDefinitionId);

    const periodMs = periodStart.getTime();

    // Hatalı, hizasız veya henüz tamamlanmamış dönem için iş üretme.
    if (
      !Number.isFinite(periodMs) ||
      periodMs % PERIOD_MS !== 0 ||
      periodMs + PERIOD_MS > Date.now()
    ) {
      throw new Error(
        'Hesap dönemi tamamlanmış ve 15 dakikaya hizalı olmalı.',
      );
    }

    // Aynı birim listede iki kez gelse bile tek kez işleme al.
    const uniqueUnitIds = [...new Set(unitIds)];

    for (const unitId of uniqueUnitIds) {
      this.validateId(unitId);
    }

    // Aktif birim bulunmadığında DB'ye boş INSERT gönderme.
    if (uniqueUnitIds.length === 0) {
      return [];
    }

    // Bu callback içindeki bütün sorgular aynı transaction'da çalışır.
    // Başarılı olursa commit; herhangi biri hata verirse rollback olur.
    return this.repository.manager.transaction(
    'READ COMMITTED',
    async (manager): Promise<string[]> => {
        //repository.query yerine transaction'ın manager.query metodunu kullanıyoruz.
        //this.repository.query çağrısını kullansaydık sorgunun bu transaction’a dahil olmasını garanti edemezdik.
        const inserted = await manager.query<Array<{ id: string }>>(
        `
            INSERT INTO mini_pms.calculation_job (
            cron_job_definition_id,
            organization_unit_id,
            job_type,
            period_start
            )
            SELECT
            $1::bigint,
            units.unit_id,
            'ENERGY_CALCULATION',
            $3::timestamptz
            FROM unnest($2::bigint[]) AS units(unit_id)

            ON CONFLICT ON CONSTRAINT
            uq_calculation_job_unit_type_period
            DO NOTHING

            RETURNING id
        `,
        [
            cronDefinitionId,
            uniqueUnitIds,
            periodStart.toISOString(),
        ],
        );

        // Önceden var olan işler için yeni mesaj üretmiyoruz.
        if (inserted.length === 0) {
        return [];
        }

        const jobIds = inserted.map((job) => job.id);

        // Her yeni job için bir mesaj kimliği oluştur.
        const eventIds = jobIds.map(() => randomUUID());

        // Yeni job'ların mesajlarını da aynı transaction'da sakla.
        await manager.query(
        `
            INSERT INTO mini_pms.event_outbox (
            event_id,
            destination,
            message_key,
            payload
            )
            SELECT
            messages.event_id,
            $3::varchar,
            messages.job_id,
            jsonb_build_object('jobId', messages.job_id)
            FROM unnest(
            $1::uuid[],
            $2::text[]
            ) AS messages(event_id, job_id)
             --unnest dizileri satır düzenine geçiriyor
        `,
        [
            eventIds,
            jobIds,
            'mpms.calculation.jobs',
        ],
        );

        // Callback bitince TypeORM commit yapar.
        // createForPeriod çağrısı başarılı tamamlandığında
        // job'lar ve mesajları birlikte kaydedilmiş olacak.
        return jobIds;
    },
    //bu transactional işlem sayesinde aynı job iki otubox deseni oluşturmaz
    //outbox deseni oluşturulmadan job kaydı oluşturulmaz
);
  }

  async recalculateUnitMonth(
  unitId: string,
  month: string,
): Promise<RecalculateUnitMonthResult> {
  // HTTP'den gelen BIGINT kimliği string olarak doğrula.

  if (
    typeof unitId !== 'string' ||
    !/^[1-9]\d{0,18}$/.test(unitId) ||
    BigInt(unitId) > MAX_BIGINT
  ) {
    throw new BadRequestException('Geçersiz birim kimliği.');
  }

  // 2026-1, 2026-13 ve tarih dışındaki değerleri kabul etme.
  if (
    typeof month !== 'string' ||
    !/^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(month)
  ) {
    throw new BadRequestException('Ay YYYY-MM biçiminde olmalı.');
  }

  const from = new Date(`${month}-01T00:00:00.000Z`);
  const to = new Date(from);


  to.setUTCMonth(to.getUTCMonth() + 1);

  if (to.getTime() > Date.now()) {
    throw new BadRequestException(
      'Yalnızca tamamlanmış bir ay yeniden hesaplanabilir.',
    );
  }

  const requestedPeriods = (to.getTime() - from.getTime()) / PERIOD_MS;

  const queuedPeriods = await this.repository.manager.transaction(
    'READ COMMITTED',
    async (manager) => {
      const [unit] = await manager.query<Array<{ id: string }>>(
        `
          SELECT id
          FROM mini_pms.organization_unit
          WHERE id = $1::bigint
            AND is_active
            AND NOT is_deleted
          FOR SHARE --birimin aktiflik kontrolü ile kuyruğa alma arasındaki boşluğu koruyor.
        `,
        [unitId],
      );

      if (!unit) {
        throw new NotFoundException('Aktif birim bulunamadı.');
      }

      const [summary] = await manager.query<Array<{ queued: number }>>(
        `
          WITH queued_jobs AS (
            INSERT INTO mini_pms.calculation_job AS job (
              organization_unit_id,
              job_type,
              period_start
            )
            SELECT $1::bigint, 'ENERGY_CALCULATION', period.start_at
            FROM generate_series(
              $2::timestamptz,
              $3::timestamptz - INTERVAL '15 minutes',
              INTERVAL '15 minutes'
            ) AS period(start_at)
            ORDER BY period.start_at

            -- Benzersizlik kuralı aynı birim/tür/dönem için job'ı bulur.
            -- Job ID korunur. Bitmiş işin deneme ve sahiplik alanları sıfırlanır.
            ON CONFLICT ON CONSTRAINT uq_calculation_job_unit_type_period
            DO UPDATE SET status = 'PENDING',
                          attempt_count = 0,
                          claimed_by = NULL,
                          lease_until = NULL,
                          next_attempt_at = NULL,
                          last_error = NULL,
                          started_at = NULL,
                          completed_at = NULL
            WHERE job.status IN ('COMPLETED', 'NO_DATA', 'FAILED')

            -- PENDING veya IN_PROGRESS satırları değişmez ve RETURNING'e girmez.
            RETURNING id
          ),
          queued_messages AS (
            -- Yalnızca bu istekle kuyruğa alınan işler için mesaj oluştur.
            -- Job değişikliği ve outbox INSERT'i aynı transaction'da kalır.
            INSERT INTO mini_pms.event_outbox (
              event_id, destination, message_key, payload
            )
            SELECT gen_random_uuid(),
                   'mpms.calculation.jobs',
                   id::text,
                   jsonb_build_object('jobId', id::text)
            FROM queued_jobs
            RETURNING id
          )
          SELECT COUNT(*)::int AS queued
          FROM queued_messages
        `,
        [unitId, from.toISOString(), to.toISOString()],
      );

      return summary.queued;
    },
  );

  return {
    unitId,
    month,
    requestedPeriods,
    queuedPeriods,
    alreadyPendingOrRunning: requestedPeriods - queuedPeriods,
  };
}

  private validateId(id: string): void {
    // Kimlikler pozitif PostgreSQL BIGINT string'i olmalı.
    if (
      !/^[1-9]\d*$/.test(id) ||
      BigInt(id) > MAX_BIGINT
    ) {
      throw new Error('Geçerli bir pozitif bigint kimliği gerekli.');
    }
  }
}