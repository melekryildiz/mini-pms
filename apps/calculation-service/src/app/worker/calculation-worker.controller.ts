import { Controller, Inject, Logger } from '@nestjs/common';
import { Ctx, EventPattern, Payload, RmqContext } from '@nestjs/microservices';
import { setTimeout as sleep } from 'node:timers/promises';

import {
  CalculationWorkerStore,
  type CalculationOutcome,
  type ClaimedCalculationJob,
} from './calculation-worker-store.service.js';

export const CALCULATION_PROCESSOR = Symbol('CALCULATION_PROCESSOR');

export interface CalculationProcessor {
  // Hesabı hazırla. DB yazılarını store geçerli sahiplik altında çalıştırır.
  calculate(job: ClaimedCalculationJob): Promise<CalculationOutcome>;
}

const MAX_JOB_ID = 9_223_372_036_854_775_807n;
const LEASE_RENEWAL_MS = 30_000;

@Controller()
export class CalculationWorkerController {
  private readonly logger = new Logger(CalculationWorkerController.name);

  constructor(
    private readonly store: CalculationWorkerStore,
    @Inject(CALCULATION_PROCESSOR)
    private readonly processor: CalculationProcessor,
  ) {}

  @EventPattern('calculation.execute')
  async execute(
    @Payload() payload: unknown,
    @Ctx() context: RmqContext,
  ): Promise<void> {
    const channel = context.getChannelRef();
    const message = context.getMessage();

    const jobId =
      payload !== null && typeof payload === 'object' && 'jobId' in payload
        ? payload.jobId
        : undefined;

    // RabbitMQ mesajındaki PostgreSQL BIGINT kimliğini string olarak doğrula.
    if (
      typeof jobId !== 'string' ||
      !/^[1-9]\d{0,18}$/.test(jobId) ||
      BigInt(jobId) > MAX_JOB_ID
    ) {
      channel.nack(message, false, false);
      return;
    }

    let deadLetter = false;

    try {
      const job = await this.store.claim(jobId);

      if (job) {
        try {
          const outcome = await this.calculateWithLease(job);
          if (outcome) await this.store.finish(job, outcome);
        } catch (error: unknown) {
          const reason = error instanceof Error ? error.message : String(error);
          // ACK'ten önce retry veya FAILED + outbox transaction'ını bekle.
          await this.store.fail(job, reason);
        }
      } else {
        // Tekrar teslim edilen geçerli job ACK, olmayan job dead-letter alır.
        deadLetter = !(await this.store.exists(jobId));
      }
    } catch (error: unknown) {
      this.logger.error(
        `Job ${jobId} için durum işlemi başarısız.`,
        error instanceof Error ? (error.stack ?? error.message) : String(error),
      );
      // Geçici DB hatasında hızlı bir yeniden teslim döngüsünü yavaşlat.
      await sleep(1000);
      channel.nack(message, false, true);
      return;
    }

    if (deadLetter) {
      channel.nack(message, false, false);
      return;
    }

    // Sahiplik kaybedildiyse işi geçerli sahip veya recovery ele alır.
    channel.ack(message);
  }

  private async calculateWithLease(
    job: ClaimedCalculationJob,
  ): Promise<CalculationOutcome | undefined> {
    const stop = new AbortController();
    const renewal = this.keepLeaseAlive(job, stop.signal);
    let outcome: CalculationOutcome;
    let ownsLease: boolean;
    try {
      outcome = await this.processor.calculate(job);
    } finally {
      // Sonuç veya retry yazımından önce devam eden yenilemeyi bitir.
      stop.abort();
      ownsLease = await renewal;
    }
    return ownsLease ? outcome : undefined;
  }

  private async keepLeaseAlive(
    job: ClaimedCalculationJob,
    signal: AbortSignal,
  ): Promise<boolean> {
    while (!signal.aborted) {
      try {
        await sleep(LEASE_RENEWAL_MS, undefined, { signal });
      } catch (error: unknown) {
        if (signal.aborted) return true;
        throw error;
      }
      if (signal.aborted) return true;

      try {
        if (!(await this.store.renewLease(job))) return false;
      } catch (error: unknown) {
        // Geçici DB hatasında bir sonraki tur yeniden dener.
        // finish() sonuç yazarken geçerli sahipliği ayrıca doğrular.
        this.logger.warn(
          `Job ${job.id} lease yenilemesi başarısız: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
    return true;
  }
}
