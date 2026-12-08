import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';

type ReactivePeriodType = 'INTERVAL' | 'DAY' | 'MONTH';

interface ReactiveReportRequest {
  unitId: string;
  from: string;
  to: string;
  periodType: ReactivePeriodType;
}

interface ReactiveReportRow {
  period_start: Date;
  inductive_ratio: string | null;
  capacitive_ratio: string | null;
  inductive_limit: string | null;
  capacitive_limit: string | null;
}

const MAX_BIGINT = 9_223_372_036_854_775_807n;

function parseUtcDate(value: unknown): Date {
  // Rapor filtresi UTC takvim günü alır. Örnek: "2026-02-01".
  if (typeof value !== 'string' || !/^[1-9]\d{3}-\d{2}-\d{2}$/.test(value)) {
    throw new BadRequestException('Tarih YYYY-MM-DD biçiminde olmalı.');
  }

  const date = new Date(`${value}T00:00:00.000Z`);

  // Date bazı taşan günleri sonraki aya taşıyabilir.
  // ISO değerini karşılaştırarak 2026-02-30 gibi girdileri reddet.
  if (
    !Number.isFinite(date.getTime()) ||
    date.toISOString().slice(0, 10) !== value
  ) {
    throw new BadRequestException('Geçersiz takvim tarihi.');
  }

  return date;
}

@Injectable()
export class ReactiveReportService {
  constructor(@InjectDataSource() private readonly db: DataSource) {}

  async getReport(input: ReactiveReportRequest) {
    const { unitId, periodType } = input;

    // BIGINT ID'yi JavaScript Number'a çevirmeden doğrula.
    if (
      typeof unitId !== 'string' ||
      !/^[1-9]\d{0,18}$/.test(unitId) ||
      BigInt(unitId) > MAX_BIGINT
    ) {
      throw new BadRequestException('Geçersiz birim kimliği.');
    }

    if (
      periodType !== 'INTERVAL' &&
      periodType !== 'DAY' &&
      periodType !== 'MONTH'
    ) {
      throw new BadRequestException('Geçersiz periyot tipi.');
    }

    const from = parseUtcDate(input.from);
    const to = parseUtcDate(input.to);

    if (from >= to) {
      throw new BadRequestException('Bitiş tarihi başlangıçtan sonra olmalı.');
    }

    const rows = await this.db.query<ReactiveReportRow[]>(
      `
        SELECT
          r.period_start,
          r.inductive_ratio::text AS inductive_ratio,
          r.capacitive_ratio::text AS capacitive_ratio,
          inductive.limit_value::text AS inductive_limit,
          capacitive.limit_value::text AS capacitive_limit
        FROM mini_pms.reactive_result AS r

        -- İki limit ayrı zaman aralıklarında değişebilir.
        -- Her nokta için dönem başlangıcında geçerli limiti seçiyoruz.
        -- LEFT JOIN, geçerli limit yoksa sonuç satırını korur.
        LEFT JOIN mini_pms.reactive_limit_config AS inductive
          ON inductive.organization_unit_id = r.organization_unit_id
         AND inductive.limit_type = 'INDUCTIVE'
         AND inductive.valid_from <= r.period_start
         AND (inductive.valid_to IS NULL OR r.period_start < inductive.valid_to)

        LEFT JOIN mini_pms.reactive_limit_config AS capacitive
          ON capacitive.organization_unit_id = r.organization_unit_id
         AND capacitive.limit_type = 'CAPACITIVE'
         AND capacitive.valid_from <= r.period_start
         AND (capacitive.valid_to IS NULL OR r.period_start < capacitive.valid_to)

        WHERE r.organization_unit_id = $1::bigint
          AND r.period_type = $2
          -- Başlangıç dahil, bitiş hariç. Mart başı şubat raporuna girmez.
          AND r.period_start >= $3::timestamptz
          AND r.period_start < $4::timestamptz
        ORDER BY r.period_start
      `,
      [unitId, periodType, from.toISOString(), to.toISOString()],
    );

    return {
      unitId,
      periodType,
      points: rows.map((row) => ({
        // Tarihi ve alan adlarını web'in kullanacağı yanıta çevir.
        // Oranları ondalık string, tanımsız oranları null olarak koru.
        periodStart: row.period_start.toISOString(),
        inductiveRatio: row.inductive_ratio,
        capacitiveRatio: row.capacitive_ratio,
        inductiveLimit: row.inductive_limit,
        capacitiveLimit: row.capacitive_limit,
      })),
    };
  }
}