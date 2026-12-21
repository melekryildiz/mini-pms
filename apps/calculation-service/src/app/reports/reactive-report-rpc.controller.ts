import { BadRequestException, Controller, HttpException } from '@nestjs/common';
import { MessagePattern, Payload, RpcException } from '@nestjs/microservices';

import { ReactiveReportService } from './reactive-report.service.js';

// Servisin kabul ettiği istek tipini kullan.
// Böylece RPC controller aynı alanları ikinci kez tanımlamaz.
type ReportRequest = Parameters<ReactiveReportService['getReport']>[0];

@Controller()
export class ReactiveReportRpcController {
  constructor(private readonly reports: ReactiveReportService) {}

  @MessagePattern('calculation.getReactiveReport')
  async getReactiveReport(@Payload() payload?: ReportRequest) {
    try {
      // Boş veya geçersiz mesajı servis metoduna aktarmadan reddet.
      // Birim, periyot ve tarih alanlarını rapor servisi doğrular.
      if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
        throw new BadRequestException('Geçersiz rapor isteği.');
      }

      return await this.reports.getReport(payload);
    } catch (error: unknown) {
      // Örneğin hatalı tarih için 400 bilgisini Gateway'e taşı.
      if (error instanceof HttpException) {
        throw new RpcException({
          statusCode: error.getStatus(),
          message: error.message,
        });
      }

      throw error;
    }
  }

  @MessagePattern('get-reactive-results')
  daily(@Payload() data: ExportRange) {
    return this.reports.exportRows(data, 'daily');
  }

  @MessagePattern('get-limit-exceedances')
  exceedances(@Payload() data: ExportRange) {
    return this.reports.exportRows(data, 'exceedances');
  }
}

type ExportRange = Parameters<ReactiveReportService['exportRows']>[0];
