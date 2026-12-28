import type { DataSource } from 'typeorm';
import { CalculationWorkerStore } from './calculation-worker-store.service';

jest.mock('@nestjs/typeorm', () => ({
  InjectDataSource: () => () => undefined,
}));

function setup() {
  const query = jest.fn();
  const manager = { query };
  const db = {
    query,
    transaction: (run: (tx: typeof manager) => Promise<unknown>) =>
      run(manager),
  };
  const store = new CalculationWorkerStore(db as unknown as DataSource);
  const outcome = {
    status: 'COMPLETED' as const,
    persist: jest.fn().mockResolvedValue(undefined),
  };
  return { store, query, manager, outcome };
}

describe('CalculationWorkerStore', () => {
  const job = {
    id: '7',
    organization_unit_id: '2',
    attempt_count: 1,
    period_start: new Date(),
    lease_until: new Date(),
    claimed_by: 'owner',
  };
  const owner = [{ id: job.id }];

  it('sahiplenilemeyen iş ile var olmayan işi ayırt eder', async () => {
    const { store, query } = setup();
    query.mockResolvedValueOnce([]).mockResolvedValueOnce([{ exists: true }]);
    await expect(store.claim(job.id)).resolves.toBeUndefined();
    await expect(store.exists(job.id)).resolves.toBe(true);
  });

  it('yenilemede sahiplik belirtecini gönderir, kaybedilen sahipliği bildirir', async () => {
    const { store, query } = setup();
    query
      .mockResolvedValueOnce([job])
      .mockResolvedValueOnce(owner)
      .mockResolvedValueOnce([]);
    await expect(store.claim(job.id)).resolves.toEqual(job);
    await expect(store.renewLease(job)).resolves.toBe(true);
    expect(query).toHaveBeenLastCalledWith(expect.any(String), [
      job.id,
      job.claimed_by,
      120,
    ]);
    await expect(store.renewLease(job)).resolves.toBe(false);
  });

  it('sahiplik kaybedildiyse sonuç veya hata yazmaz', async () => {
    const { store, query, outcome } = setup();
    query.mockResolvedValue([]);
    await expect(store.finish(job, outcome)).resolves.toBe(false);
    await expect(store.fail(job, 'timeout')).resolves.toBe(false);
    expect(outcome.persist).not.toHaveBeenCalled();
    expect(query).toHaveBeenCalledTimes(2);
  });

  it('sonucu ve tamamlanma olayını aynı işlemde kaydeder', async () => {
    const { store, query, outcome, manager } = setup();
    query.mockResolvedValueOnce(owner).mockResolvedValueOnce(owner);
    await expect(store.finish(job, outcome)).resolves.toBe(true);
    expect(outcome.persist).toHaveBeenCalledWith(manager);
    expect(query).toHaveBeenLastCalledWith(
      expect.stringContaining('mpms.calculation.result'),
      [job.id],
    );
  });

  it('kayıt sırasında süre dolarsa işlemin geri alınması için hata fırlatır', async () => {
    const { store, query, outcome } = setup();
    query.mockResolvedValueOnce(owner).mockResolvedValueOnce([]);
    await expect(store.finish(job, outcome)).rejects.toThrow(
      'lease süresi doldu',
    );
    expect(outcome.persist).toHaveBeenCalledTimes(1);
    expect(query).toHaveBeenCalledTimes(2);
  });

  it('yeniden denenecek iş için nihai sonuç olayı oluşturmaz', async () => {
    const { store, query } = setup();
    query
      .mockResolvedValueOnce(owner)
      .mockResolvedValueOnce([{ status: 'PENDING' }]);
    await expect(store.fail(job, 'timeout')).resolves.toBe(true);
    expect(query).toHaveBeenCalledTimes(2);
    expect(query).toHaveBeenLastCalledWith(expect.any(String), [
      job.id,
      'timeout',
      expect.any(String),
    ]);
  });

  it('süresi dolan tüm işleri işler, sadece FAILED için sonuç olayı üretir', async () => {
    const { store, query } = setup();
    query
      .mockResolvedValueOnce([{ id: '7' }, { id: '8' }])
      .mockResolvedValueOnce([{ status: 'PENDING' }])
      .mockResolvedValueOnce([{ status: 'FAILED' }]);
    await expect(store.recoverExpiredJobs()).resolves.toBe(2);
    expect(query).toHaveBeenCalledTimes(4);
    expect(query).toHaveBeenLastCalledWith(
      expect.stringContaining('mpms.calculation.result'),
      ['8'],
    );
  });
});
