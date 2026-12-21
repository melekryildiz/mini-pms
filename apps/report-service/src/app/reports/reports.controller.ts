import { Controller, UseFilters } from '@nestjs/common';
import { MessagePattern, BaseRpcExceptionFilter } from '@nestjs/microservices';
import { ReportsService } from './reports.service';
import type { GetReportRequestDto } from './dto/get-report-request.dto';
import type { ListReportRequestsDto } from './dto/list-report-requests.dto';
@Controller()
@UseFilters(new BaseRpcExceptionFilter())
export class ReportsController {
  constructor(private readonly reports: ReportsService) {}
  @MessagePattern('create-report-request') create(data: unknown) {
    return this.reports.create(data);
  }
  @MessagePattern('get-report-requests-list') list(
    data: ListReportRequestsDto,
  ) {
    return this.reports.list(data);
  }
  @MessagePattern('get-report-request-details') details(
    data: GetReportRequestDto,
  ) {
    return this.reports.details(data);
  }
}
