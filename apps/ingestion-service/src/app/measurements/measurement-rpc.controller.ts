import {
  Controller,
  HttpException,
  Logger,
} from '@nestjs/common';

import {
  MessagePattern,
  Payload,
  RpcException,
} from '@nestjs/microservices';

import { TimeoutError } from 'rxjs';

import { MeasurementLatestService } from './measurement-latest.service.js';

@Controller()
export class MeasurementRpcController {
  private readonly logger = new Logger(
    MeasurementRpcController.name,
  );

  constructor(
    private readonly latestService: MeasurementLatestService,
  ) {}

  @MessagePattern('get-unit-instant-values')
  async getUnitInstantValues(
    @Payload() payload: { unitId: string },
  ) {
    try {
      const unitId = payload?.unitId;

      // TypeScript tipi dışarıdan gelen mesajı doğrulamaz.
      // Hatalı kimliği servis çağrısından önce reddediyoruz.
      if (
        typeof unitId !== 'string' ||
        !/^[1-9]\d{0,18}$/.test(unitId) ||
        BigInt(unitId) > 9_223_372_036_854_775_807n
      ) {
        throw new RpcException({
          statusCode: 400,
          message: 'Geçersiz birim kimliği.',
        });
      }

      return await this.latestService.getUnitInstantValues(unitId);
    } catch (error: unknown) {
      // Yukarıda oluşturduğumuz RPC hatasını değiştirme.
      if (error instanceof RpcException) {
        throw error;
      }

      // LatestService içindeki Redis/cache hataları gibi
      // Nest HTTP exception'larını RPC cevabına dönüştür.
      if (error instanceof HttpException) {
        throw new RpcException({
          statusCode: error.getStatus(),
          message: error.message,
        });
      }

      // Unit Service'in yanıt vermemesi.
      if (error instanceof TimeoutError) {
        throw new RpcException({
          statusCode: 504,
          message: 'Unit Service zamanında yanıt vermedi.',
        });
      }

      // Unit Service'ten gelen RPC hatası sade bir nesne olabilir.
      if (error !== null && typeof error === 'object') {
        const details = error as Record<string, unknown>;

        const allowedStatuses = [400, 404, 503, 504];

        if (
          typeof details.statusCode === 'number' &&
          allowedStatuses.includes(details.statusCode) &&
          typeof details.message === 'string'
        ) {
          throw new RpcException({
            statusCode: details.statusCode,
            message: details.message,
          });
        }
      }

      this.logger.error(
        error instanceof Error
          ? error.message
          : 'Beklenmeyen anlık değer hatası.',
      );

      // İç hata ayrıntılarını kullanıcıya göndermiyoruz.
      throw new RpcException({
        statusCode: 500,
        message: 'Anlık değerler alınamadı.',
      });
    }
  }
}