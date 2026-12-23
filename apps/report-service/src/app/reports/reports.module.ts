import { MonthlyReportsService } from './monthly-reports.service';
import { Module } from '@nestjs/common';
import { ClientsModule } from '@nestjs/microservices';
import { TypeOrmModule } from '@nestjs/typeorm';
import { RedisCacheModule } from '../cache/redis-cache.module';
import { ReportRequestEntity } from './entities/report-request.entity';
import { ReportsController } from './reports.controller';
import { ReportRenderer } from './report-renderer';
import { ReportWorker } from './report-worker';
import { ReportsService } from './reports.service';
import { reportTransport } from './transport';
@Module({
  imports: [
    RedisCacheModule,
    TypeOrmModule.forFeature([ReportRequestEntity]),
    ClientsModule.register([
      { name: 'REPORT_JOBS', ...reportTransport('mpms.report.jobs') },
      { name: 'UNIT', ...reportTransport('mpms.unit') },
      { name: 'CALC', ...reportTransport('mpms.calculation.rpc') },
    ]),
  ],
  controllers: [ReportsController, ReportWorker],
  providers: [ReportsService, ReportRenderer, MonthlyReportsService],
})
export class ReportsModule {}
