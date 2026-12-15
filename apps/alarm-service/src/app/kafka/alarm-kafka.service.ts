import {
  Injectable,
  Logger,
  type OnModuleInit,
  type OnModuleDestroy,
} from '@nestjs/common';

import { InjectDataSource } from '@nestjs/typeorm';

import type { DataSource } from 'typeorm';

import { Kafka, type EachMessagePayload } from 'kafkajs';

import { setTimeout as sleep } from 'node:timers/promises';

import { AlarmsService } from '../alarms/alarms.service';

import type { LimitExceededEvent } from '../alarms/alarm.types';

// Calculation Service tarafından üretilen olaylar.
const source = 'mpms.limit.exceeded';

// Alarm Service tarafından üretilecek olaylar.
const destination = 'mpms.alarm.event';

// PostgreSQL event_outbox tablosundan
// okuyacağımız kolonların TypeScript karşılığı.

type Row = {
  id: string;
  event_id: string;
  message_key: string;
  payload: object;
};

function validId(x: unknown) {
  return (
    typeof x === 'string' &&
    /^[1-9]\d{0,18}$/.test(x) &&
    BigInt(x) <= 9223372036854775807n
  );
}

function decimal(x: unknown) {
  return typeof x === 'string' && /^-?\d+(\.\d+)?$/.test(x);
}

// Bu fonksiyon mesajı parse eder ve
// gereken alanların mevcut olduğunu doğrular.

function parse(raw: string): LimitExceededEvent | null {
  let e;

  try {
    // JSON metnini JavaScript nesnesine dönüştür.

    e = JSON.parse(raw);
  } catch {
    return null;
  }

  // Mesaj alanlarını çalışma zamanında kontrol et.

  if (
    // Event ID string olmalı.
    typeof e?.eventId !== 'string' ||
    // UUID formatında olmalı.
    !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(e.eventId) ||
    // Organizasyon birimi kimliği geçerli olmalı.
    !validId(e.unitId) ||
    // Limit aşımı kimliği geçerli olmalı.
    !validId(e.exceedanceId) ||
    // Desteklenen alarm türlerinden biri olmalı.
    !['IMPORT', 'EXPORT', 'INDUCTIVE', 'CAPACITIVE'].includes(e.limitType) ||
    // Ölçüm dönemi geçerli bir tarih olmalı.
    typeof e.periodStart !== 'string' ||
    !Number.isFinite(Date.parse(e.periodStart)) ||
    // Dönem türü bulunmalı.
    typeof e.periodType !== 'string' ||
    !e.periodType.trim() ||
    // Gerçekleşen değer sayısal olmalı.
    !decimal(e.actualValue) ||
    // Limit değeri sayısal olmalı.
    !decimal(e.limitValue)
  ) {
    return null;
  }

  return e;
}

@Injectable()
export class AlarmKafkaService implements OnModuleInit, OnModuleDestroy {
  private readonly kafka = new Kafka({
    clientId: 'mini-pms-alarm',

    brokers: (process.env.KAFKA_BROKERS ?? 'localhost:9092')
      .split(',')
      .map((x) => x.trim()),
  });

  private readonly consumer = this.kafka.consumer({
    groupId: 'mpms.alarm-service',
  });

  private readonly producer = this.kafka.producer();

  // Uygulama kapatılırken publisher döngüsünü
  // durdurmak için kullanılır.

  private stopped = false;

  // Arka planda çalışan publisher işlemini saklar.
  //
  // Uygulama kapatılırken tamamlanmasını bekleyeceğiz.

  private task?: Promise<void>;

  constructor(
    // Outbox tablosunu okumak için PostgreSQL bağlantısı.
    @InjectDataSource()
    private readonly db: DataSource,

    // Kafka olaylarını işleyecek alarm servisi.
    private readonly alarms: AlarmsService,
  ) {}

  async onModuleInit() {
    // Kafka Producer bağlantısını oluştur.

    await this.producer.connect();

    // Kafka Consumer bağlantısını oluştur.

    await this.consumer.connect();

    // Limit aşımı topic'ine abone ol.

    await this.consumer.subscribe({
      topic: source,

      fromBeginning: true,
    });

    // Kafka mesajlarını dinlemeye başla.

    await this.consumer.run({
      autoCommit: false,

      eachMessage: (payload) => this.handle(payload),
    });

    this.task = this.publishLoop();
  }

  // Kafka tarafından gelen her mesaj
  // bu metot içerisinde işlenir.

  private async handle({ topic, partition, message }: EachMessagePayload) {
    const event = parse(message.value?.toString() ?? '');

    if (event) {
      await this.alarms.consumeLimitExceeded(event);
    } else {
      await this.producer.send({
        topic: source + '.dlq',

        acks: -1,

        messages: [
          {
            key: message.key,

            value: message.value ?? '',

            headers: {
              partition: String(partition),
              offset: message.offset,
            },
          },
        ],
      });
    }

    // Yalnızca PostgreSQL işlemi veya DLQ yayını
    // başarıyla tamamlandıktan sonra çalışır.
    //
    // Yukarıdaki await işlemlerinden biri hata verirse
    // bu satıra ulaşılmaz.

    await this.consumer.commitOffsets([
      {
        topic,

        partition,

        offset: String(BigInt(message.offset) + 1n),
      },
    ]);
  }

  // Uygulama açık olduğu sürece gönderilmeyi
  // bekleyen alarm olaylarını kontrol eder.

  private async publishLoop() {
    while (!this.stopped) {
      try {
        // Bir olay gönderildiyse beklemeden
        // sıradaki olaya geç.

        if (await this.publishOne()) {
          continue;
        }
      } catch (error) {
        // Kafka veya PostgreSQL hatası oluşursa
        // hata kaydını yaz.
        //
        // Yayınlanamayan outbox kaydı daha sonra
        // tekrar denenecek.

        Logger.error(error, AlarmKafkaService.name);
      }

      // Bekleyen olay yoksa veya hata oluştuysa
      // bir saniye sonra tekrar kontrol et.

      await sleep(1000);
    }
  }

  // Gönderilmeyi bekleyen tek bir alarm olayını
  // PostgreSQL'den alır ve Kafka'ya gönderir.

  private publishOne() {
    return this.db.transaction(async (manager) => {
      // Henüz Kafka'ya gönderilmemiş ilk
      // alarm olayını seçiyoruz.

      const [row] = await manager.query<Row[]>(
        `
          SELECT
            id,
            event_id,
            message_key,
            payload

          FROM mini_pms.event_outbox

          WHERE destination = $1

            AND published_at IS NULL

            AND available_at <= statement_timestamp()

          ORDER BY available_at, id

          LIMIT 1

          FOR UPDATE SKIP LOCKED
        `,

        [destination],
      );

      // Gönderilmeyi bekleyen kayıt yoksa çık.

      if (!row) {
        return false;
      }

      await this.producer.send({
        // mpms.alarm.event
        topic: destination,

        // Kafka broker onayını bekle.
        acks: -1,

        messages: [
          {
            // Organizasyon birimi kimliği.
            key: row.message_key,

            value: JSON.stringify({
              ...row.payload,
              eventId: row.event_id,
            }),
          },
        ],
      });

      // Kafka gönderimi başarıyla tamamlandıktan
      // sonra outbox kaydını işaretle.
      //
      // Kafka gönderimi hata verirse buraya
      // ulaşılmaz ve transaction rollback edilir.

      await manager.query(
        `
          UPDATE mini_pms.event_outbox

          SET published_at = statement_timestamp()

          WHERE id = $1
        `,
        [row.id],
      );

      return true;
    });
  }
  // Uygulama kapatılırken Kafka bağlantılarını
  // kontrollü biçimde sonlandırır.

  async onModuleDestroy() {
    // Publisher döngüsünün yeni işlem
    // başlatmasını engelle.

    this.stopped = true;

    // Kafka Consumer bağlantısını kapat.

    await this.consumer.disconnect();

    // Devam eden publisher işleminin
    // tamamlanmasını bekle.

    await this.task;

    // Kafka Producer bağlantısını kapat.

    await this.producer.disconnect();
  }
}
