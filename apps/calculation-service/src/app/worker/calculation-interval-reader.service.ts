import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';

export interface CalculationInterval {
  device_id: string;
  active_import_kwh: string;
  active_export_kwh: string;
  inductive_kvarh: string;
  capacitive_kvarh: string;
}

@Injectable()
export class CalculationIntervalReader {
  constructor(@InjectDataSource() private readonly db: DataSource) {}

  async read(
    deviceIds: readonly string[],
    periodStart: Date,
  ): Promise<CalculationInterval[] | null> {
    const uniqueDeviceIds = [...new Set(deviceIds)];

    // Hesap için sayaç bulunamadıysa dönem sonucu üretemeyiz.
    if (uniqueDeviceIds.length === 0) return null;

    const intervals = await this.db.query<CalculationInterval[]>(
      `
        SELECT
          device_id::text AS device_id,
          active_import_kwh::text AS active_import_kwh,
          active_export_kwh::text AS active_export_kwh,
          inductive_kvarh::text AS inductive_kvarh,
          capacitive_kvarh::text AS capacitive_kvarh
        FROM mini_pms.interval
        WHERE device_id = ANY($1::bigint[])
          AND period_start = $2::timestamptz
        ORDER BY device_id
      `,
      [uniqueDeviceIds, periodStart.toISOString()],
    );

    // (device_id, period_start) benzersiz olduğu için her sayaçtan
    // en fazla bir satır gelir. Sayı eksikse dönem verisi eksiktir.
    return intervals.length === uniqueDeviceIds.length ? intervals : null;
  }
}