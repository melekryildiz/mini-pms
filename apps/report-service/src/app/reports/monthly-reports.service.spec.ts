import {
  previousMonth,
  MonthlyReportsService,
} from './monthly-reports.service';
import type { DataSource } from 'typeorm';
jest.mock('@nestjs/typeorm', () => ({
  InjectDataSource: () => () => undefined,
}));
describe('Aylık otomatik raporlar', () => {
  it.each([
    ['2026-12-31T21:00:00Z', '2026-12'],
    ['2026-12-31T20:59:59Z', '2026-11'],
    ['2024-03-01T03:00:00Z', '2024-02'],
  ])('%s İstanbul ay sınırı', (date, expected) => {
    expect(previousMonth(new Date(date), 'Europe/Istanbul')).toBe(expected);
  });
  it('yalnızca aktif cron tanımını çalıştırır', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2027-01-01T02:59:58Z'));
    const query = jest
      .fn()
      .mockResolvedValueOnce([
        { schedule: '0 6 1 * *', timezone: 'Europe/Istanbul' },
      ])
      .mockResolvedValue([]);
    const service = new MonthlyReportsService({
      query,
    } as unknown as DataSource);
    const run = jest
      .spyOn(service, 'generateMonthlyReactiveReports')
      .mockResolvedValue(1);
    try {
      await service.onModuleInit();
      await jest.advanceTimersByTimeAsync(1000);
      expect(run).not.toHaveBeenCalled();
      await jest.advanceTimersByTimeAsync(1000);
      expect(run).toHaveBeenCalledWith('2026-12');
      await jest.advanceTimersByTimeAsync(60000);
      expect(run).toHaveBeenCalledTimes(1);
    } finally {
      service.onModuleDestroy();
      jest.useRealTimers();
    }
  });
});
