import {
  BadGatewayException,
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  GatewayTimeoutException,
  Get,
  HttpCode,
  HttpException,
  Inject,
  Param,
  Post,
  Req,
  StreamableFile,
  UnauthorizedException,
} from '@nestjs/common';
import { ClientProxy } from '@nestjs/microservices';
import { firstValueFrom, timeout, TimeoutError } from 'rxjs';
import { Readable } from 'node:stream';
import { Roles } from '../../auth/decorators/roles.decorator';

type AuthRequest = {
  user?: {
    sub?: string;
    realm_access?: { roles?: string[] };
    unit_ids?: string[];
  };
};
type Details = {
  fileId?: string;
  status: string;
  requestedBy: string;
  reportType: string;
  reportRequestId: string;
};
function actor(req: AuthRequest) {
  const userId = req.user?.sub;
  if (!userId) throw new UnauthorizedException();
  return {
    userId,
    isAdmin: req.user?.realm_access?.roles?.includes('admin') === true,
  };
}

@Controller('report-requests')
@Roles('admin', 'operator', 'viewer')
export class ReportRequestsController {
  constructor(@Inject('REPORT_SERVICE') private readonly client: ClientProxy) {}
  private async rpc<T>(pattern: string, data: object): Promise<T> {
    try {
      return await firstValueFrom(
        this.client.send<T>(pattern, data).pipe(timeout(5000)),
      );
    } catch (error) {
      if (error instanceof TimeoutError) throw new GatewayTimeoutException();
      if (error && typeof error === 'object' && 'statusCode' in error) {
        const code = Number(error.statusCode);
        if ([400, 403, 404, 409].includes(code))
          throw new HttpException('Rapor talebi işlenemedi', code);
      }
      throw new BadGatewayException('Rapor servisine ulaşılamadı');
    }
  }

  @Post()
  @HttpCode(202)
  create(@Req() req: AuthRequest, @Body() report: Record<string, unknown>) {
    const { userId, isAdmin } = actor(req);
    if (!report || typeof report.unitId !== 'string')
      throw new BadRequestException();
    if (
      !isAdmin &&
      !(
        Array.isArray(req.user?.unit_ids) &&
        req.user.unit_ids.includes(report.unitId)
      )
    )
      throw new ForbiddenException();
    return this.rpc('create-report-request', { report, requestedBy: userId });
  }
  @Post('list')
  @HttpCode(200)
  list(
    @Req() req: AuthRequest,
    @Body() body: { page?: number; pageSize?: number },
  ) {
    return this.rpc('get-report-requests-list', {
      ...actor(req),
      page: body?.page ?? 1,
      pageSize: body?.pageSize ?? 20,
    });
  }
  private async owned(req: AuthRequest, id: string) {
    const user = actor(req);
    const row = await this.rpc<Details>('get-report-request-details', {
      ...user,
      reportRequestId: id,
    });
    // Dosya adresine gitmeden önce sahipliği Gateway'de de doğrula.
    if (!user.isAdmin && row.requestedBy !== user.userId)
      throw new ForbiddenException();
    return row;
  }
  @Get(':reportRequestId')
  async details(@Req() req: AuthRequest, @Param('reportRequestId') id: string) {
    const row = await this.owned(req, id);
    return { ...row, fileId: undefined };
  }
  @Get(':reportRequestId/file')
  async download(
    @Req() req: AuthRequest,
    @Param('reportRequestId') id: string,
  ) {
    const row = await this.owned(req, id);
    if (row.status !== 'COMPLETED' || !row.fileId)
      throw new ConflictException('Rapor hazır değil');
    const {
      JSREPORT_ADMIN,
      JSREPORT_PASSWORD,
      JSREPORT_URL = 'http://localhost:5488',
    } = process.env;
    if (!JSREPORT_ADMIN || !JSREPORT_PASSWORD || !/^[\w-]+$/.test(row.fileId))
      throw new BadGatewayException();
    const pdf = row.reportType === 'MONTHLY_REACTIVE';
    const type = pdf
      ? 'application/pdf'
      : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    const response = await fetch(
      JSREPORT_URL + '/reports/' + row.fileId + '/content',
      {
        headers: {
          Authorization:
            'Basic ' +
            Buffer.from(JSREPORT_ADMIN + ':' + JSREPORT_PASSWORD).toString(
              'base64',
            ),
        },
        redirect: 'error',
        signal: AbortSignal.timeout(30000),
      },
    ).catch(() => {
      throw new BadGatewayException('jsreport erişilemiyor');
    });
    if (
      !response.ok ||
      !response.body ||
      response.headers.get('content-type')?.split(';')[0] !== type
    ) {
      await response.body?.cancel();
      throw new BadGatewayException('Rapor dosyası alınamadı');
    }
    return new StreamableFile(Readable.fromWeb(response.body), {
      type,
      disposition:
        'attachment; filename="report-' + id + (pdf ? '.pdf' : '.xlsx') + '"',
    });
  }
}
