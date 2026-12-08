import {
  BadGatewayException,
  Body,
  Controller,
  GatewayTimeoutException,
  Get,
  HttpCode,
  HttpException,
  HttpStatus,
  Inject,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import { ClientProxy } from '@nestjs/microservices';
import { firstValueFrom, timeout, TimeoutError } from 'rxjs';

import { Roles } from '../../auth/decorators/roles.decorator';

@Controller('calculations')
export class CalculationsController {
  constructor(
    @Inject('CALCULATION_SERVICE')
    private readonly calculationClient: ClientProxy,
  ) {}

  @Post('units/:unitId/recalculate-unit')
  @Roles('admin', 'operator')
  @HttpCode(HttpStatus.ACCEPTED)
  recalculateUnit(
    @Param('unitId') unitId: string,
    @Body('month') month: unknown,
  ) {
    // Yazma isteği. Yalnızca admin ve operator iş planlayabilir.
    return this.request('calculation.recalculateUnit', { unitId, month });
  }

  @Get('units/:unitId/reactive-report')
  @Roles('admin', 'operator', 'viewer')
  getReactiveReport(
    @Param('unitId') unitId: string,
    @Query('from') from: string,
    @Query('to') to: string,
    @Query('periodType') periodType: string,
  ) {
    // Okuma isteği. Viewer da kaydedilmiş sonuçları görebilir.
    // Tarih ve periyot doğrulaması Calculation Service'te çalışır.
    return this.request('calculation.getReactiveReport', {
      unitId,
      from,
      to,
      periodType,
    });
  }

  private async request(pattern: string, payload: unknown): Promise<unknown> {
    try {
      // İki HTTP ucu aynı client'ı kullanır.
      // Calculation Service'te hangi metodun çalışacağını pattern belirler.
      return await firstValueFrom(
        this.calculationClient.send(pattern, payload).pipe(timeout(5_000)),
      );
    } catch (error: unknown) {
      if (error instanceof TimeoutError) {
        throw new GatewayTimeoutException(
          'Calculation Service zamanında yanıt vermedi.',
        );
      }

      if (
        error !== null &&
        typeof error === 'object' &&
        'statusCode' in error &&
        'message' in error &&
        (error.statusCode === 400 || error.statusCode === 404) &&
        typeof error.message === 'string'
      ) {
        throw new HttpException(error.message, error.statusCode);
      }

      throw new BadGatewayException('Hesaplama servisi isteği işleyemedi.');
    }
  }
}
