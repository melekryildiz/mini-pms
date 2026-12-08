jest.mock('@nestjs/typeorm', () => ({
  InjectDataSource: () => () => undefined,
}));

import type { DataSource } from 'typeorm';
import { CalculationIntervalReader } from './calculation-interval-reader.service';

describe('CalculationIntervalReader', () => {
  const periodStart = new Date('2026-11-30T06:30:00.000Z');
  const interval = {
    device_id: '42',
    active_import_kwh: '30.125',
    active_export_kwh: '0',
    inductive_kvarh: '1.2',
    capacitive_kvarh: '0',
  };
  const query = jest.fn();
  const reader = new CalculationIntervalReader({
    query,
  } as unknown as DataSource);

  beforeEach(() => query.mockReset());

  it('seçilen sayacın ölçümünü ondalık değerleri koruyarak döndürür', async () => {
    query.mockResolvedValue([interval]);

    await expect(reader.read(['42', '42'], periodStart)).resolves.toEqual([
      interval,
    ]);
    expect(query).toHaveBeenCalledWith(
      expect.stringContaining('period_start = $2::timestamptz'),
      [['42'], periodStart.toISOString()],
    );
  });

  it('gerekli ölçümlerden biri eksikse kısmi veri döndürmez', async () => {
    query.mockResolvedValue([interval]);

    await expect(reader.read(['42', '43'], periodStart)).resolves.toBeNull();
  });

  it('sayaç seçilmemişse DB sorgusu çalıştırmaz', async () => {
    await expect(reader.read([], periodStart)).resolves.toBeNull();
    expect(query).not.toHaveBeenCalled();
  });

  it('DB hatasını eksik ölçüm olarak yorumlamaz', async () => {
    const error = new Error('DB unavailable');
    query.mockRejectedValue(error);

    await expect(reader.read(['42'], periodStart)).rejects.toBe(error);
  });
});
