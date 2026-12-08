import {
  BeforeApplicationShutdown,
  Injectable,
  Logger,
  OnApplicationShutdown,
  OnModuleInit,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { Kafka } from 'kafkajs';
import { setTimeout as sleep } from 'node:timers/promises';
import { DataSource } from 'typeorm';

const LIMIT_TOPIC = 'mpms.limit.exceeded';
const RESULT_TOPIC = 'mpms.calculation.result';

interface PendingKafkaEvent {
  id: string;
  event_id: string;
  message_key: string;
  payload: Record<string, unknown>;
}

@Injectable()
export class CalculationKafkaOutboxService
  implements OnModuleInit, BeforeApplicationShutdown, OnApplicationShutdown
{
  private readonly logger = new Logger(CalculationKafkaOutboxService.name);
  private readonly stop = new AbortController();
  private loopTasks: Promise<void>[] = [];

  private readonly producer = new Kafka({
    clientId: 'mini-pms-calculation',
    brokers: (process.env.KAFKA_BROKERS ?? 'localhost:9092')
      .split(',')
      .map((broker) => broker.trim())
      .filter(Boolean),
    connectionTimeout: 3_000,
    requestTimeout: 5_000,
    retry: { retries: 2 },
  }).producer({
    allowAutoTopicCreation: false,
  });

  private connection: Promise<void> | undefined;

  constructor(@InjectDataSource() private readonly db: DataSource) {}

  onModuleInit(): void {
    // Açılış Kafka bağlantısını beklemez. Gönderim ayrı döngüde ilerler.
    this.loopTasks = [this.runLoop(LIMIT_TOPIC), this.runLoop(RESULT_TOPIC)];
  }

  private async runLoop(topic: string): Promise<void> {
    const { signal } = this.stop;

    while (!signal.aborted) {
      try {
        // Başarılı gönderimden sonra sıradaki kaydı hemen dene.
        // Kayıt yoksa veya gönderim hata verdiyse aşağıda bekle.
        if (await this.publishOne(topic)) continue;
      } catch (error: unknown) {
        this.logger.error(
          `Kafka olayı gönderilemedi (${topic}).`,
          error instanceof Error ? error.message : String(error),
        );
      }

      try {
        await sleep(1_000, undefined, { signal });
      } catch (error: unknown) {
        if (signal.aborted) break;
        throw error;
      }
    }
  }

  async publishOne(topic = LIMIT_TOPIC): Promise<boolean> {
    return this.db.transaction(async (manager) => {
      const [event] = await manager.query<PendingKafkaEvent[]>(
        `
          SELECT id, event_id, message_key, payload
          FROM mini_pms.event_outbox
          WHERE destination = $1
            AND published_at IS NULL
            AND available_at <= statement_timestamp()
          ORDER BY available_at, id
          LIMIT 1
          FOR UPDATE SKIP LOCKED
        `,
        [topic],
      );

      if (!event) return false;

      // İlk uygun olay geldiğinde bağlan. Bağlantı kurulamazsa sonraki
      // tur yeniden connect() çağırabilsin diye bekleyen Promise'i temizle.
      this.connection ??= this.producer.connect().catch((error: unknown) => {
        this.connection = undefined;
        throw error;
      });
      await this.connection;

      // Satır kilidi(FOR UPDATE SKIP LOCKED) başka replikanın aynı kaydı eşzamanlı göndermesini önler.
      // Key birim ID'sidir. Event ID, aynı olay tekrar giderse sabit kalır.
      await this.producer.send({
        topic,
        acks: -1, //Kafka lideri, mesajın senkron durumdaki replikalara yazıldığını onaylayınca send() başarılı döner.
        messages: [
          {
            key: event.message_key,
            value: JSON.stringify({
              ...event.payload,
              eventId: event.event_id,
            }),
          },
        ],
      });

      // Broker onayı gelmeden kayıt gönderilmiş sayılmaz.
      // send() hata verirse bu satır çalışmaz ve sonraki tur tekrar dener.
      await manager.query(
        `
          UPDATE mini_pms.event_outbox
          SET published_at = statement_timestamp()
          WHERE id = $1::bigint
        `,
        [event.id],
      );

      return true;
    });
  }

  async beforeApplicationShutdown(): Promise<void> {
    // Yeni gönderim başlatma. Devam eden gönderimin ve DB işleminin bitmesini bekle.
    this.stop.abort();
    await Promise.all(this.loopTasks);
  }

  async onApplicationShutdown(): Promise<void> {
    if (this.connection) await this.producer.disconnect();
  }
}
