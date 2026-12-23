import {
  BadGatewayException,
  BadRequestException,
  Controller,
  Get,
  Query,
  GatewayTimeoutException,
  HttpCode,
  HttpStatus,
  Inject,
  NotFoundException,
  Param,
  Post,
  Req,
  UnauthorizedException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { ClientProxy } from '@nestjs/microservices';
import { firstValueFrom, timeout, TimeoutError } from 'rxjs';
import { Roles } from '../../auth/decorators/roles.decorator';

type AuthRequest = {
  user?: {
    preferred_username?: string;
    realm_access?: { roles?: string[] };
    unit_ids?: string[];
  };
};

type AlarmReply =
  | { kind: 'SUCCESS'; alarm: object }
  | { kind: 'NOT_FOUND' | 'INVALID_TRANSITION' };

// Global JwtAuthGuard kullanıcıyı doğrular, RolesGuard iki uçta da rolü denetler.
@Controller('alarms')
@Roles('operator')
export class AlarmsController {
  constructor(@Inject('ALARM_SERVICE') private readonly client: ClientProxy) {}

  private async read(
    pattern: string,
    request: AuthRequest,
    filter: object = {},
  ) {
    const user = request.user;
    const ids = user?.unit_ids;
    const unitIds = user?.realm_access?.roles?.includes('admin')
      ? null
      : Array.isArray(ids)
        ? ids.filter(
            (id) =>
              typeof id === 'string' &&
              /^[1-9]\d{0,18}$/.test(id) &&
              BigInt(id) <= 9223372036854775807n,
          )
        : [];
    try {
      return await firstValueFrom(
        this.client.send(pattern, { unitIds, ...filter }).pipe(timeout(5000)),
      );
    } catch (error) {
      if (error instanceof TimeoutError) throw new GatewayTimeoutException();
      throw new BadGatewayException();
    }
  }

  @Get()
  @Roles('viewer', 'operator', 'admin')
  list(
    @Req() request: AuthRequest,
    @Query('status') status?: string,
    @Query('page') raw = '1',
  ) {
    if (
      (status !== undefined &&
        !['OPEN', 'ACKNOWLEDGED', 'CLOSED'].includes(status)) ||
      !/^[1-9]\d{0,6}$/.test(raw)
    )
      throw new BadRequestException();
    return this.read('alarm.list', request, {
      status: status ?? null,
      page: Number(raw),
    });
  }

  @Get('overview')
  @Roles('viewer', 'operator', 'admin')
  overview(@Req() request: AuthRequest) {
    return this.read('alarm.overview', request);
  }

  @Post(':id/ack')
  @HttpCode(HttpStatus.OK)
  acknowledge(@Param('id') id: string, @Req() request: AuthRequest) {
    return this.send('alarm.ack', id, request);
  }

  @Post(':id/close')
  @HttpCode(HttpStatus.OK)
  close(@Param('id') id: string, @Req() request: AuthRequest) {
    return this.send('alarm.close', id, request);
  }

  private async send(
    pattern: 'alarm.ack' | 'alarm.close',
    id: string,
    request: AuthRequest,
  ) {
    // Denetim kaydına yalnızca doğrulanmış JWT'deki kullanıcı adı gider.
    const username = request.user?.preferred_username;
    if (typeof username !== 'string' || !username.trim()) {
      throw new UnauthorizedException('Token içinde kullanıcı adı bulunamadı.');
    }

    let result: AlarmReply;
    try {
      // RabbitMQ yanıtı için en fazla beş saniye bekle.
      result = await firstValueFrom(
        this.client
          .send<AlarmReply>(pattern, { id, username })
          .pipe(timeout(5000)),
      );
    } catch (error: unknown) {
      if (error instanceof TimeoutError) {
        throw new GatewayTimeoutException(
          'Alarm servisi zamanında yanıt vermedi.',
        );
      }
      if (
        error !== null &&
        typeof error === 'object' &&
        'statusCode' in error &&
        error.statusCode === 400
      ) {
        throw new BadRequestException('Geçersiz alarm isteği.');
      }
      throw new BadGatewayException('Alarm servisine ulaşılamadı.');
    }

    // D-10 gereği tekrar ACK ve CLOSE mevcut alarmı 200 ile döndürür.
    // Kapalı alarma ACK ve açık alarma CLOSE ise 422 ile reddedilir.
    if (result?.kind === 'NOT_FOUND') {
      throw new NotFoundException('Alarm bulunamadı.');
    }
    if (result?.kind === 'INVALID_TRANSITION') {
      throw new UnprocessableEntityException('Geçersiz alarm geçişi.');
    }
    if (result?.kind !== 'SUCCESS' || !result.alarm) {
      throw new BadGatewayException('Alarm servisinden geçersiz yanıt geldi.');
    }
    return result.alarm;
  }
}
