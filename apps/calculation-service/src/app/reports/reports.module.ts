import { Module } from '@nestjs/common';

import { ReactiveReportRpcController } from './reactive-report-rpc.controller.js';
import { ReactiveReportService } from './reactive-report.service.js';

@Module({
  // Nest bu controller'daki @MessagePattern metodunu keşfeder.
  controllers: [ReactiveReportRpcController],

  // Controller rapor servisini constructor'dan alır.
  // Rapor servisi mevcut TypeORM DataSource bağlantısını kullanır.
  providers: [ReactiveReportService],
})
export class ReportsModule {}