import { BadRequestException } from '@nestjs/common';
import type { DataSource } from 'typeorm';
import { ReactiveReportService } from './reactive-report.service';

jest.mock('@nestjs/typeorm', () => ({
  InjectDataSource: () => () => undefined,
}));

describe('ReactiveReportService', () => {
  const input = {
    unitId: '9223372036854775807',
    periodType: 'DAY' as const,
    from: '2024-02-29',
    to: '2024-03-01',
  };
  const query = jest.fn();
  const service = new ReactiveReportService({ query } as unknown as DataSource);
  beforeEach(() => {
    query.mockReset();
  });

  it('artık günü kabul eder, BIGINT ve ondalık değerlerin hassasiyetini korur', async () => {
    const start = '2024-02-29T00:00:00.000Z';
    query.mockResolvedValue([
      {
        period_start: new Date(start),
        inductive_ratio: '20.0001',
        capacitive_ratio: null,
        inductive_limit: '20',
        capacitive_limit: null,
      },
    ]);
    await expect(service.getReport(input)).resolves.toEqual({
      unitId: input.unitId,
      periodType: 'DAY',
      points: [
        {
          periodStart: start,
          inductiveRatio: '20.0001',
          capacitiveRatio: null,
          inductiveLimit: '20',
          capacitiveLimit: null,
        },
      ],
    });
    expect(query).toHaveBeenCalledWith(expect.any(String), [
      input.unitId,
      'DAY',
      start,
      '2024-03-01T00:00:00.000Z',
    ]);
  });

  it.each([
    { unitId: '0' },
    { unitId: '9223372036854775808' },
    { from: '2023-02-29' },
    { from: '29/02/2024' },
    { to: input.from },
    { to: '2024-02-28' },
  ])('geçersiz filtreyi sorgudan önce reddeder %j', async (patch) => {
    const invalid = { ...input, ...patch };
    await expect(service.getReport(invalid)).rejects.toThrow(
      BadRequestException,
    );
    await expect(service.exportRows(invalid, 'daily')).rejects.toThrow(
      BadRequestException,
    );
    expect(query).not.toHaveBeenCalled();
  });

  it('desteklenmeyen periyodu reddeder', async () => {
    const invalid = { ...input, periodType: 'WEEK' } as unknown as Parameters<
      typeof service.getReport
    >[0];
    await expect(service.getReport(invalid)).rejects.toThrow(
      BadRequestException,
    );
    expect(query).not.toHaveBeenCalled();
  });

  it.each([
    ['daily', 'mini_pms.reactive_result'],
    ['exceedances', 'mini_pms.limit_exceedance'],
  ] as const)(
    '%s için doğru kaynağı ve yerel günleri kullanır',
    async (kind, table) => {
      query.mockResolvedValue([]);
      await expect(service.exportRows(input, kind)).resolves.toEqual([]);
      expect(query).toHaveBeenCalledWith(expect.stringContaining(table), [
        input.unitId,
        input.from,
        input.to,
      ]);
    },
  );
});
