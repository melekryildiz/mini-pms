import {
  BeforeApplicationShutdown,
  Inject,
  Injectable,
  Logger,
  OnApplicationShutdown,
  OnModuleInit,
} from '@nestjs/common';
import { ClientProxy } from '@nestjs/microservices';
import { firstValueFrom, timeout } from 'rxjs';
import { CronJob } from 'cron';
import { setTimeout as sleep } from 'node:timers/promises';

import { CalculationJobsService } from '../jobs/calculation-jobs.service.js';
import { CronJobDefinitionService } from '../jobs/cron-job-definition.service.js';
import type { CronJobDefinitionEntity } from '../jobs/entities/cron-job-definition.entity.js';
import { SchedulerLockService } from './scheduler-lock.service.js';

// Unit Service daha fazla alan döndürebilir.
// Biz burada yalnızca ihtiyaç duyduğumuz alanları tanımlıyoruz.
interface UnitListResponse {
  data: Array<{ id: string }>;
  total: number;
}

const PAGE_SIZE = 100;
const PERIOD_MS = 15 * 60 * 1000;
const DEFAULT_CATCH_UP_PERIODS = 4;
const MAX_CATCH_UP_PERIODS = 96;

@Injectable()
export class CalculationSchedulerService
  implements OnModuleInit, BeforeApplicationShutdown, OnApplicationShutdown
{
  private readonly logger = new Logger(CalculationSchedulerService.name);
  // Tanım ID'si -> çalışan timer ve kurulduğu ayarlar.
  private readonly cronJobs = new Map<
    string,
    { signature: string; job: CronJob }
  >();
  private readonly refreshController = new AbortController();
  private refreshTask: Promise<void> | null = null;

  constructor(
    // Birim listesini isteyen RabbitMQ client'ı.
    @Inject('UNIT_SERVICE')
    private readonly unitClient: ClientProxy,

    // Aynı dönem için replikalar arasındaki üretim kilidi.
    private readonly lockService: SchedulerLockService,

    // Job ve outbox kayıtlarını birlikte oluşturan servis.
    private readonly jobsService: CalculationJobsService,
    private readonly definitionsService: CronJobDefinitionService,
  ) {}

  onModuleInit(): void {
    this.refreshTask = this.runDefinitionRefreshLoop();
  }

  private async runDefinitionRefreshLoop(): Promise<void> {
    const { signal } = this.refreshController;

    while (!signal.aborted) {
      try {
        await this.refreshDefinitions();
      } catch (error: unknown) {
        this.logger.error(
          'Cron tanımları okunamadı.',
          error instanceof Error ? error.message : String(error),
        );
      }

      // Bu aralık yalnızca DB ayarlarını yeniden okuma sıklığıdır.
      try {
        await sleep(30_000, undefined, { signal });
      } catch (error: unknown) {
        if (signal.aborted) break;
        this.logger.error(
          'Cron yenileme beklemesi başarısız.',
          error instanceof Error ? error.message : String(error),
        );
      }
    }
  }

  async refreshDefinitions(): Promise<void> {
    const { signal } = this.refreshController;
    if (signal.aborted) return;

    const definitions = await this.definitionsService.findActive();
    if (signal.aborted) return;

    const supported = definitions.filter(
      (definition) => definition.job_name === 'ENERGY_CALCULATION',
    );
    const activeIds = new Set(supported.map(({ id }) => id));

    // Pasifleşen veya silinen tanımların zamanlayıcılarını durdur.
    for (const [id, { job }] of this.cronJobs) {
      if (!activeIds.has(id)) {
        await job.stop();
        this.cronJobs.delete(id);
      }
    }

    for (const definition of supported) {
      if (signal.aborted) return;
      try {
        await this.registerDefinition(definition);
      } catch (error: unknown) {
        this.logger.error(
          `${definition.job_name} zamanlaması kurulamadı.`,
          error instanceof Error ? error.message : String(error),
        );
      }
    }
  }

  async getActiveUnitIds(): Promise<string[]> {
    const unitIds = new Set<string>();

    let page = 1;
    let receivedCount = 0;

    while (true) {
      // Unit Service'e soruyu gönderdiğimiz satır burası.
      // send() cevap bekleyen RPC isteğidir.
      const result = await firstValueFrom(
        this.unitClient
          .send<UnitListResponse>('unit.findAll', {
            page: String(page),
            limit: String(PAGE_SIZE),

            // Yalnızca aktif birimler.
            is_active: 'true',

            // Sayfaları belirli bir sırayla okuyalım.
            sortBy: 'id',
            sortOrder: 'ASC',
          })
          .pipe(
            // Servis cevap vermezse sonsuza kadar bekleme.
            timeout(5000),
          ),
      );

      // Beklenmeyen cevabı boş liste gibi kabul etmiyoruz.
      if (
        !result ||
        !Array.isArray(result.data) ||
        !Number.isSafeInteger(result.total) ||
        result.total < 0
      ) {
        throw new Error('Unit Service geçersiz liste cevabı döndürdü.');
      }

      for (const unit of result.data) {
        unitIds.add(unit.id);
      }

      receivedCount += result.data.length;

      // Bütün kayıtlar okundu. Toplam 0 ise burada da sonlanır.
      if (receivedCount >= result.total) {
        return [...unitIds];
      }

      // Daha fazla kayıt olduğu söylenmesine rağmen boş sayfa geldiyse
      // eksik listeyle hesaplama işleri oluşturmaya devam etme.
      if (result.data.length === 0) {
        throw new Error('Unit Service birim listesi eksik döndü.');
      }

      page += 1;
    }
  }

  async createJobsForDefinition(
    definition: CronJobDefinitionEntity,
    periodStart: Date,
  ): Promise<string[]> {
    // Pasif bir zamanlama iş üretmemeli.
    if (!definition.is_active) {
      return [];
    }

    // Başka cron tanımı yanlışlıkla enerji hesabı başlatmasın.
    if (definition.job_name !== 'ENERGY_CALCULATION') {
      throw new Error(`Desteklenmeyen scheduler işi: ${definition.job_name}`);
    }

    const lock = await this.lockService.acquire(
      definition.job_name,
      periodStart,
    );

    // Başka replika üretimi üstlendiyse bu denemede devam etme.
    if (!lock) {
      return [];
    }

    try {
      // RabbitMQ üzerinden Unit Service'ten bütün aktif birimleri al.
      const unitIds = await this.getActiveUnitIds();

      // Liste okunurken kilidin süresi dolmuş olabilir.
      // Yazmaya geçmeden sahipliği kontrol et ve süreyi yenile.
      const renewed = await this.lockService.renew(lock);

      if (!renewed) {
        throw new Error(
          'Scheduler kilidinin sahipliği kaybedildi; iş üretimi durduruldu.',
        );
      }

      // job ve outbox mesajlarını aynı transaction'da oluşturur.
      const jobIds = await this.jobsService.createForPeriod(
        definition.id,
        unitIds,
        periodStart,
      );

      this.logger.log(
        `${periodStart.toISOString()} dönemi için ` +
          `${jobIds.length} yeni hesaplama işi oluşturuldu.`,
      );

      return jobIds;
    } finally {
      // Liste okuma veya DB işlemi hata verse de kilidi bırakmayı dene.
      try {
        await this.lockService.release(lock);
      } catch (error: unknown) {
        // Kilit bırakma hatası
        // Redis anahtarı TTL sonunda kendiliğinden sona erer.
        this.logger.error(
          'Scheduler kilidi bırakılamadı.',
          error instanceof Error ? error.message : String(error),
        );
      }
    }
  }
  async registerDefinition(definition: CronJobDefinitionEntity): Promise<void> {
    if (this.refreshController.signal.aborted) return;
    const timezone = definition.metadata.timezone;
    const catchUpPeriods =
      definition.metadata.catchUpPeriods === undefined
        ? DEFAULT_CATCH_UP_PERIODS
        : definition.metadata.catchUpPeriods;

    // Ayarlar değişmemişse çalışan timer'ı yeniden kurma.
    const signature = JSON.stringify([
      definition.job_name,
      definition.schedule,
      timezone,
      catchUpPeriods,
      definition.is_active,
    ]);
    const existing = this.cronJobs.get(definition.id);
    if (existing?.signature === signature) {
      return;
    }

    // Değişen veya pasifleşen tanımın eski timer'ını kaldır.
    if (existing) {
      await existing.job.stop();
      this.cronJobs.delete(definition.id);
    }
    if (this.refreshController.signal.aborted || !definition.is_active) {
      return;
    }
    if (definition.job_name !== 'ENERGY_CALCULATION') {
      throw new Error(`Desteklenmeyen scheduler işi: ${definition.job_name}`);
    }
    if (typeof timezone !== 'string' || !timezone.trim()) {
      throw new Error('Cron tanımında metadata.timezone gerekli.');
    }
    if (
      typeof catchUpPeriods !== 'number' ||
      !Number.isInteger(catchUpPeriods) ||
      catchUpPeriods < 0 ||
      catchUpPeriods > MAX_CATCH_UP_PERIODS
    ) {
      throw new Error(
        `metadata.catchUpPeriods 0–${MAX_CATCH_UP_PERIODS} arasında bir tamsayı olmalı.`,
      );
    }

    const job = CronJob.from({
      // Tetiklenme ayarı koddan değil, veritabanındaki tanımdan gelir.
      cronTime: definition.schedule,
      timeZone: timezone,
      start: false,
      waitForCompletion: true,
      onTick: async () => {
        const end = Math.floor(Date.now() / PERIOD_MS) * PERIOD_MS;
        const start = end - Math.max(1, catchUpPeriods) * PERIOD_MS;
        for (let time = start; time < end; time += PERIOD_MS) {
          if (this.refreshController.signal.aborted) return;
          const period = new Date(time);
          try {
            await this.createJobsForDefinition(definition, period);
          } catch (error: unknown) {
            this.logger.error(
              `${definition.job_name} ${period.toISOString()} dönemi planlanamadı.`,
              error instanceof Error ? error.message : String(error),
            );
          }
        }
      },
    });

    this.cronJobs.set(definition.id, { signature, job });
    job.start();
    if (catchUpPeriods > 0) await job.fireOnTick();
  }

  async beforeApplicationShutdown(): Promise<void> {
    this.refreshController.abort();
    await this.refreshTask;
    // Yeni tetikleri durdur, çalışan callback'lerin bitmesini bekle.
    await Promise.all([...this.cronJobs.values()].map(({ job }) => job.stop()));
    this.cronJobs.clear();
  }

  async onApplicationShutdown(): Promise<void> {
    // Uygulama kapatılırken RPC bağlantısını kapat.
    await this.unitClient.close();
  }
}
