import { Controller, HttpException } from '@nestjs/common';
import { MessagePattern, Payload, RpcException } from '@nestjs/microservices';

import { CalculationJobsService } from './calculation-jobs.service.js';

interface RecalculateUnitPayload {
  unitId: string;
  month: string;
}

@Controller()
export class CalculationJobsRpcController {
  constructor(private readonly jobs: CalculationJobsService) {}

  @MessagePattern('calculation.recalculateUnit')
  async recalculateUnit(@Payload() payload?: RecalculateUnitPayload) {
    try {
      // Gateway'den gelen alanları iş servisine ilet.
      // Eksik alanı servis doğrulaması 400 olarak reddeder.
      // Sonuç, job ve outbox transaction'ı commit edildikten sonra döner.
      return await this.jobs.recalculateUnitMonth(
        payload?.unitId ?? '',
        payload?.month ?? '',
      );
    } catch (error: unknown) {

      // Gateway'in bu hataları okuyabilmesi için RPC biçimine çevir.
      if (error instanceof HttpException) {
        throw new RpcException({
          statusCode: error.getStatus(),
          message: error.message,
        });
      }

      throw error;
    }
  }
}