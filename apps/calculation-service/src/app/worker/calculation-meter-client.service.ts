import { Inject, Injectable } from '@nestjs/common';
import { ClientProxy } from '@nestjs/microservices';
import { firstValueFrom, timeout } from 'rxjs';

const MAX_BIGINT = 9_223_372_036_854_775_807n;

function isMeterId(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    /^[1-9]\d{0,18}$/.test(value) &&
    BigInt(value) <= MAX_BIGINT
  );
}

@Injectable()
export class CalculationMeterClient {
  constructor(
    @Inject('UNIT_SERVICE')
    private readonly unitClient: ClientProxy,
  ) {}

  async findMeterIds(unitId: string): Promise<string[]> {
    // Sayaç seçimi Unit Service'e ait. Worker yalnızca birim ID'sini gönderir.
    const response: unknown = await firstValueFrom(
      this.unitClient
        .send<unknown>('unit.findCalculationMeterIds', { unitId })
        .pipe(timeout(5_000)),
    );

    // RPC'nin dönüş tipi çalışma zamanında garanti edilmez.
    // Hatalı cevapla ölçüm sorgusuna geçmek yerine worker'a hata ilet.
    if (!Array.isArray(response) || !response.every(isMeterId)) {
      throw new Error('Unit Service geçersiz hesaplama sayacı listesi döndürdü.');
    }

    return response;
  }
}