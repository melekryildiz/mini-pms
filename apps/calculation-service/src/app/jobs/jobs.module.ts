import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { CronJobDefinitionEntity } from './entities/cron-job-definition.entity.js';
import { CronJobDefinitionService } from './cron-job-definition.service.js';
import { CalculationJobEntity } from './entities/calculation-job.entity.js';
import { CalculationJobsRpcController } from './calculation-jobs-rpc.controller.js';
import { CalculationJobsService } from './calculation-jobs.service.js';
import { EventOutboxEntity } from './entities/event-outbox.entity.js';

@Module({
  imports: [
    // Bu modüldeki servisler cron repository'sini kullanabilir.
    TypeOrmModule.forFeature([
        CronJobDefinitionEntity,
        CalculationJobEntity,
        EventOutboxEntity,
    ]),
  ],

  // Nest, yeniden hesaplama RPC handler'ını bu controller üzerinden bulur.
  controllers: [CalculationJobsRpcController],

  // NestJS bu servisi oluşturup bağımlılıklarını bağlar.
  providers: [CronJobDefinitionService,CalculationJobsService],

  // SchedulerModule bu modülü import ettiğinde
  // veriye bu servis üzerinden erişebilecek.
  exports: [CronJobDefinitionService,CalculationJobsService,],
})
export class JobsModule {}
