import { Module } from '@nestjs/common';
import { RedisModule } from '@mini-pms/redis';

import { CalculationQueueModule } from '../queue/calculation-queue.module.js';
import { UnitServiceClientModule } from '../queue/unit-service-client.module.js';
import { JobsModule } from '../jobs/jobs.module.js';
import { SchedulerLockService } from './scheduler-lock.service.js';
import { CalculationSchedulerService } from './calculation-scheduler.service.js';
import { CalculationKafkaOutboxService } from './calculation-kafka-outbox.service.js';
import { CalculationOutboxService } from './calculation-outbox.service.js';

@Module({
  imports: [
    // Cron tanımlarını okuyan ve job oluşturan servisler.
    JobsModule,
    CalculationQueueModule,
    UnitServiceClientModule,

    // Scheduler kilidi için mevcut Redis bağlantımız.
    RedisModule.forRoot({
      options: {
        host: process.env.REDIS_HOST ?? '127.0.0.1',
        port: Number(process.env.REDIS_PORT ?? 6379),
        password: process.env.REDIS_PASSWORD || undefined,
      },
    }),
  ],

  providers: [
    SchedulerLockService,
    CalculationSchedulerService,
    CalculationOutboxService,
    CalculationKafkaOutboxService,
  ],
})
export class SchedulerModule {}
