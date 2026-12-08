jest.mock('@nestjs/typeorm', () => ({ InjectRepository: () => () => undefined }));
import type { Repository } from 'typeorm';
import type { CalculationJobEntity } from './entities/calculation-job.entity';
import { CalculationJobsService } from './calculation-jobs.service';

describe('CalculationJobsService', () => {
  let query: jest.Mock;
  let transaction: jest.Mock;
  let service: CalculationJobsService;
  const period = new Date('2026-11-24T10:00:00.000Z');
  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-11-24T10:15:00.000Z'));
    query = jest.fn().mockResolvedValue([])
      .mockResolvedValueOnce([{ id: '101' }, { id: '102' }]);
    transaction = jest.fn(async (_isolation, callback) => callback({ query }));
    service = new CalculationJobsService({ manager: { transaction } } as unknown as Repository<CalculationJobEntity>);
  });
  afterEach(() => jest.useRealTimers());

  it('birimleri tekilleştirir; yeni job ve mesajları aynı transaction içinde toplu yazar', async () => {
    await expect(service.createForPeriod('1', ['12', '13', '12'], period)).resolves.toEqual(['101', '102']);
    expect(transaction).toHaveBeenCalledWith('READ COMMITTED', expect.any(Function));
    expect(query).toHaveBeenCalledTimes(2);
    expect(query.mock.calls[0][1]).toEqual(['1', ['12', '13'], period.toISOString()]);
    const [eventIds, jobIds, destination] = query.mock.calls[1][1];
    expect(new Set(eventIds).size).toBe(2);
    expect(eventIds).toEqual([expect.stringMatching(/^[0-9a-f-]{36}$/), expect.stringMatching(/^[0-9a-f-]{36}$/)]);
    expect(jobIds).toEqual(['101', '102']);
    expect(destination).toBe('mpms.calculation.jobs');
  });
  it('mevcut işler tekrar gelirse yeni ID döndürmez', async () => {
    query.mockReset().mockResolvedValue([]);
    await expect(service.createForPeriod('1', ['12'], period)).resolves.toEqual([]);
    expect(query).toHaveBeenCalledTimes(1);
  });
  it('boş birim listesinde DB çağrısı yapmaz', async () => {
    await expect(service.createForPeriod('1', [], period)).resolves.toEqual([]);
    expect(query).not.toHaveBeenCalled();
    expect(transaction).not.toHaveBeenCalled();
  });
  it.each(['0', '-1', '01', 'abc', '9223372036854775808'])('geçersiz birim kimliğini reddeder: %s', async id => {
    await expect(service.createForPeriod('1', [id], period)).rejects.toThrow();
    expect(query).not.toHaveBeenCalled();
  });
  it('geçersiz cron kimliğini reddeder', async () => {
    await expect(service.createForPeriod('0', ['12'], period)).rejects.toThrow();
    expect(query).not.toHaveBeenCalled();
  });
  it.each(['invalid', '2026-11-24T10:01:00Z', '2026-11-24T10:15:00Z'])('geçersiz veya tamamlanmamış dönemi reddeder: %s', async date => {
    await expect(service.createForPeriod('1', ['12'], new Date(date))).rejects.toThrow();
    expect(query).not.toHaveBeenCalled();
  });
  it('bağlantı hatasını iş zaten varmış gibi gizlemez', async () => {
    const error = new Error('Database unavailable');
    query.mockReset().mockRejectedValue(error);
    await expect(service.createForPeriod('1', ['12'], period)).rejects.toBe(error);
  });
  it('outbox yazımı başarısızsa başarılı job IDleri döndürmez', async () => {
    const error = new Error('Outbox unavailable');
    query.mockRejectedValueOnce(error);
    // İlk mockResolvedValueOnce job INSERT için, sonraki hata outbox INSERT için.
    await expect(service.createForPeriod('1', ['12'], period)).rejects.toBe(error);
    expect(query).toHaveBeenCalledTimes(2);
  });
  it('commit hatasında oluşturulan IDleri başarı sonucu olarak döndürmez', async () => {
    const error = new Error('Commit failed');
    transaction.mockImplementation(async (_isolation, callback) => {
      await callback({ query });
      throw error;
    });
    await expect(service.createForPeriod('1', ['12'], period)).rejects.toBe(error);
  });
});
