import {
  BeforeApplicationShutdown,
  Injectable,
  Logger,
  OnModuleInit,
} from '@nestjs/common';
import { setTimeout as sleep } from 'node:timers/promises';

import { CalculationWorkerStore } from './calculation-worker-store.service.js';

const RECOVERY_INTERVAL_MS = 5_000;

@Injectable()
export class CalculationRecoveryService
  implements OnModuleInit, BeforeApplicationShutdown
{
  private readonly logger = new Logger(CalculationRecoveryService.name);
  private readonly stopController = new AbortController();
  private loopTask: Promise<void> | null = null;

  constructor(private readonly store: CalculationWorkerStore) {}

  onModuleInit(): void {
    // İlk taramayı hemen başlat. Uygulama açılışı döngüyü beklemez.
    this.loopTask = this.runLoop();
  }

  private async runLoop(): Promise<void> {
    const { signal } = this.stopController;

    while (!signal.aborted) {
      try {
        // Önce bu turdaki transaction bitsin, sonra yeni turu planla.
        const recoveredCount = await this.store.recoverExpiredJobs();

        if (recoveredCount > 0) {
          this.logger.log(
            `${recoveredCount} iş için lease sonrası durum geçişi kaydedildi.`,
          );
        }
      } catch (error: unknown) {
        // Geçici bir DB hatası sonrası döngü bir sonraki turda devam eder.
        this.logger.error(
          'Süresi dolmuş hesaplama işleri taranamadı.',
          error instanceof Error ? error.stack ?? error.message : String(error),
        );
      }

      if (signal.aborted) break;

      try {
        await sleep(RECOVERY_INTERVAL_MS, undefined, { signal });
      } catch (error: unknown) {
        // Kapanış sinyali beklemeyi keserse döngüden çık.
        if (signal.aborted) break;
        throw error;
      }
    }
  }

  async beforeApplicationShutdown(): Promise<void> {
    // Beklemedeysek hemen uyan. DB işlemi sürüyorsa bitmesini bekle.
    this.stopController.abort();
    await this.loopTask;
  }
}