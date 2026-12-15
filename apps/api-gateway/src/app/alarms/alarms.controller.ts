import {
  BadGatewayException,
  BadRequestException,
  Controller,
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

type AuthRequest = { user?: { preferred_username?: string } };

type AlarmReply =
  | { kind: 'SUCCESS'; alarm: object }
  | { kind: 'NOT_FOUND' | 'INVALID_TRANSITION' };

// Global JwtAuthGuard kullanıcıyı doğrular, RolesGuard iki uçta da rolü denetler.
@Controller('alarms')
@Roles('operator')
export class AlarmsController {
  constructor(@Inject('ALARM_SERVICE') private readonly client: ClientProxy) {}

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
