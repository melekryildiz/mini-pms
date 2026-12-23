import { CorrelationSerializer } from '@mini-pms/observability';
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
function clientTransport(queue: string) {
  const transport = reportTransport(queue);
  return {
    ...transport,
    options: { ...transport.options, serializer: new CorrelationSerializer() },
  };
}
@Module({
  imports: [
    RedisCacheModule,
    TypeOrmModule.forFeature([ReportRequestEntity]),
    ClientsModule.register([
      { name: 'REPORT_JOBS', ...clientTransport('mpms.report.jobs') },
      { name: 'UNIT', ...clientTransport('mpms.unit') },
      { name: 'CALC', ...clientTransport('mpms.calculation.rpc') },
    ]),
  ],
  controllers: [ReportsController, ReportWorker],
  providers: [ReportsService, ReportRenderer, MonthlyReportsService],
})
export class ReportsModule {}
