import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { RpcException } from '@nestjs/microservices';
import { DataSource } from 'typeorm';
import { RedisCacheService } from '../cache/redis-cache.service';
import {
  isValidCreateReportRequest,
  isValidId,
} from './validators/report-request.validator';
import type { GetReportRequestDto } from './dto/get-report-request.dto';
import type { ListReportRequestsDto } from './dto/list-report-requests.dto';

function fail(statusCode: number, message: string): never {
  throw new RpcException({ statusCode, message });
}
const fields = `r.id AS "reportRequestId", r.status, t.name AS "reportType", r.organization_unit_id AS "unitId",
 r.requested_by AS "requestedBy", r.requested_at AS "requestedAt",r.completed_at AS "completedAt",
 r.error_message AS "errorMessage",r.metadata FROM mini_pms.report_request r JOIN mini_pms.request_type t ON t.id=r.request_type_id`;
function checkActor(input: GetReportRequestDto | ListReportRequestsDto) {
  if (
    !input ||
    typeof input.userId !== 'string' ||
    !input.userId.trim() ||
    typeof input.isAdmin !== 'boolean'
  )
    fail(400, 'Geçersiz kullanıcı');
}
@Injectable()
export class ReportsService {
  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly cache: RedisCacheService,
  ) {}
  async create(input: unknown) {
    if (!isValidCreateReportRequest(input)) fail(400, 'Geçersiz rapor isteği');
    const { report, requestedBy } = input;
    const typeId = await this.cache.resolve(report.reportType, async () => {
      const [row] = await this.db.query(
        'SELECT id FROM mini_pms.request_type WHERE name=$1',
        [report.reportType],
      );
      return row?.id ?? fail(500, 'Rapor türü tanımlanmamış');
    });
    // Kullanıcının gönderebildiği alanları açıkça seç.
    const metadata =
      report.reportType === 'MONTHLY_REACTIVE'
        ? { period: report.period }
        : { startDate: report.startDate, endDate: report.endDate };
    const [row] = await this.db.query(
      `INSERT INTO mini_pms.report_request(request_type_id,organization_unit_id,requested_by,metadata)
 SELECT $1,id,$3,$4 FROM mini_pms.organization_unit WHERE id=$2
 RETURNING id AS "reportRequestId",status`,
      [typeId, report.unitId, requestedBy, metadata],
    );
    return row ?? fail(404, 'Birim bulunamadı');
  }
  async list(input: ListReportRequestsDto) {
    checkActor(input);
    const { userId, isAdmin, page, pageSize } = input;
    if (
      !Number.isSafeInteger(page) ||
      page < 1 ||
      !Number.isSafeInteger(pageSize) ||
      pageSize < 1 ||
      pageSize > 100 ||
      !Number.isSafeInteger(page * pageSize)
    )
      fail(400, 'Geçersiz sayfa');
    const items = await this.db.query(
      `SELECT ${fields} WHERE ($1::boolean OR r.requested_by=$2) ORDER BY r.requested_at DESC,r.id DESC LIMIT $3 OFFSET $4`,
      [isAdmin, userId, pageSize, (page - 1) * pageSize],
    );
    return { items, page, pageSize };
  }
  async details(input: GetReportRequestDto) {
    checkActor(input);
    if (!isValidId(input.reportRequestId)) fail(400, 'Geçersiz talep kimliği');
    const [row] = await this.db.query(
      `SELECT r.jsreport_report_id AS "fileId",${fields} WHERE r.id=$1`,
      [input.reportRequestId],
    );
    if (!row) fail(404, 'Rapor bulunamadı');
    if (!input.isAdmin && row.requestedBy !== input.userId)
      fail(403, 'Bu rapora erişemezsiniz');
    return row;
  }
}
