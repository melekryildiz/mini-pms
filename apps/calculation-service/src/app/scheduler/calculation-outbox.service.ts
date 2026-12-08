import {
  BeforeApplicationShutdown,
  Inject,
  Injectable,
  Logger,
  OnApplicationShutdown,
  OnModuleInit,
} from '@nestjs/common';

import { setTimeout as sleep } from 'node:timers/promises';
import { InjectDataSource } from '@nestjs/typeorm';
import {
  ClientProxy,
  RmqRecordBuilder,
} from '@nestjs/microservices';
import { DataSource } from 'typeorm';
import { firstValueFrom, timeout } from 'rxjs';

import {
  CALCULATION_DEAD_LETTER_CLIENT,
  CALCULATION_JOBS_CLIENT,
  CALCULATION_JOBS_DLQ,
} from '../queue/calculation-queue.module.js';

interface PendingOutboxMessage {
id: string;
  event_id: string;
  destination: 'mpms.calculation.jobs' | typeof CALCULATION_JOBS_DLQ;
  payload: {
    jobId: string;
    reason?: string;
  };
}

@Injectable()
export class CalculationOutboxService
  implements
    OnModuleInit,
    BeforeApplicationShutdown,
    OnApplicationShutdown
{   private readonly logger = new Logger(CalculationOutboxService.name);

    // Kapanışta döngüyü ve beklemeyi durdurmak için.
    private readonly stopController = new AbortController();

    // Döngünün tamamlanmasını kapanışta bekleyebilmek için.
    private loopTask: Promise<void> | null = null;

  constructor(
    // Mevcut PostgreSQL bağlantısını kullanıyoruz.
    @InjectDataSource()
    private readonly dataSource: DataSource,

    //iş kuyruğu client'ı.
    @Inject(CALCULATION_JOBS_CLIENT)
    private readonly jobsClient: ClientProxy,

    @Inject(CALCULATION_DEAD_LETTER_CLIENT)
    private readonly deadLetterClient: ClientProxy,
    ) {}

    onModuleInit(): void {
    this.loopTask = this.runLoop();
    }

    private async runLoop(): Promise<void> {
    const signal = this.stopController.signal;

    while (!signal.aborted) {
        try {
        await this.publishPending(10);
        } catch (error: unknown) {
        // Gönderim hatası döngüyü tamamen durdurmasın.
        // Başarısız mesajın published_at alanı boş kaldığı için
        // sonraki turda yeniden denenebilir.
        this.logger.error(
            'Outbox gönderimi başarısız.',
            error instanceof Error ? error.message : String(error),
        );
        }

        try {
        // Gönderim turu bittikten sonra bekle.
        // Abort sinyali gelirse bir saniyenin dolmasını bekleme.
        await sleep(1000, undefined, { signal });
        } catch (error: unknown) {
        if (signal.aborted) {
            break;
        }

        this.logger.error(
            'Outbox beklemesi başarısız.',
            error instanceof Error ? error.message : String(error),
        );
        }
    }
    }

  async publishPending(limit = 10): Promise<number> {
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
      throw new Error('Gönderim limiti 1 ile 100 arasında olmalı.');
    }

    let publishedCount = 0;

    // Her mesajı kendi transaction'ında gönder.
    // Sonraki mesaj hata verirse önceki başarılı gönderimin
    // published_at kaydını geri almamış oluruz.
    for (let index = 0; index < limit && !this.stopController.signal.aborted; index += 1) {
      const published = await this.publishOne();

      if (!published) {
        break;
      }

      publishedCount += 1;
    }

    return publishedCount;
  }

  private async publishOne(): Promise<boolean> {
    return this.dataSource.transaction(
      'READ COMMITTED',
      async (manager): Promise<boolean> => {
        const messages =
          await manager.query<PendingOutboxMessage[]>(
            `
              SELECT id, event_id, destination, payload
              FROM mini_pms.event_outbox
              WHERE published_at IS NULL
                AND destination IN ($1, $2)
                AND available_at <= statement_timestamp()
              ORDER BY available_at, id
              LIMIT 1
              FOR UPDATE SKIP LOCKED
              --FOR UPDATE: Seçilen satırı transaction bitene kadar kilitler.
              --SKIP LOCKED: Başka göndericinin kilitlediği satırı beklemeden atlar.
            `,
            ['mpms.calculation.jobs', CALCULATION_JOBS_DLQ],
          );

        const message = messages[0];

        // Bekleyen veya şu anda kilitlenebilir mesaj yok.
        if (!message) {
          return false;
        }

        const record = new RmqRecordBuilder(message.payload)
          .setOptions({
            persistent: true,

            // Yeniden gönderimde aynı mesaj kimliğini koru.
            messageId: message.event_id,
          })
          .build();

        // Worker'ın cevabını değil, gönderim onayını bekliyoruz.
        // Outbox kaydındaki hedefe göre RabbitMQ client'ını seç.
        const isDeadLetter = message.destination === CALCULATION_JOBS_DLQ;
        const client = isDeadLetter ? this.deadLetterClient : this.jobsClient;
        const pattern = isDeadLetter ? 'calculation.failed' : 'calculation.execute';

        await firstValueFrom(client.emit(pattern, record).pipe(timeout(5000)));

        // Broker onayından önce bu alanı doldurmuyoruz.
        await manager.query(
          `
            UPDATE mini_pms.event_outbox
            SET published_at = NOW()
            WHERE id = $1
          `,
          [message.id],
        );

        return true;
      },
    );
  }

  async beforeApplicationShutdown(): Promise<void> {
    // Yeni turları durdur ve varsa sleep beklemesini iptal et.
    this.stopController.abort();

    // Devam eden gönderim/transaction tamamlanmadan
    // PostgreSQL ve RabbitMQ bağlantılarının kapanmasına geçme.
    await this.loopTask;
    }

    async onApplicationShutdown(): Promise<void> {
    await Promise.all([
    this.jobsClient.close(),
    this.deadLetterClient.close(),
      ]);
    }
}