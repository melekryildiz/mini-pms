jest.mock('@mini-pms/redis', () => ({ RedisService: class RedisService {} }));
import type { RedisService } from '@mini-pms/redis';
import { SchedulerLockService } from './scheduler-lock.service';

describe('SchedulerLockService', () => {
  let set: jest.Mock;
  let evalScript: jest.Mock;
  let service: SchedulerLockService;
  const period = new Date('2026-11-24T10:00:00.000Z');
  const lock = { key: 'test-lock', token: 'owner' };

  beforeEach(() => {
    set = jest.fn().mockResolvedValue('OK');
    evalScript = jest.fn().mockResolvedValue(1);
    service = new SchedulerLockService({
      getClient: () => ({ set, eval: evalScript }),
    } as unknown as RedisService);
  });

  it('alınan kilidi sahibini ayırt eden token ile döndürür', async () => {
    const first = await service.acquire('ENERGY_CALCULATION', period);
    const second = await service.acquire('ENERGY_CALCULATION', period);
    expect(first?.key).toBe(second?.key);
    expect(first?.token).not.toBe(second?.token);
    expect(first?.token).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('başka replika kilidi aldıysa null döner', async () => {
    set.mockResolvedValue(null);
    await expect(service.acquire('ENERGY_CALCULATION', period)).resolves.toBeNull();
  });

  it.each([
    ['', period],
    ['   ', period],
    ['ENERGY_CALCULATION', new Date('invalid')],
    ['ENERGY_CALCULATION', new Date('2026-11-24T10:01:00Z')],
  ])('hatalı iş/dönem için Redis çağrısı yapmaz', async (job, date) => {
    await expect(service.acquire(job, date)).rejects.toThrow();
    expect(set).not.toHaveBeenCalled();
  });

  it('Redis bağlantı hatasını kilit doluymuş gibi gizlemez', async () => {
    const error = new Error('Redis unavailable');
    set.mockRejectedValue(error);
    await expect(service.acquire('ENERGY_CALCULATION', period)).rejects.toBe(error);
  });

  it.each(['renew', 'release'] as const)('%s sahiplik kaybolduysa false döner', async method => {
    evalScript.mockResolvedValue(0);
    await expect(service[method](lock)).resolves.toBe(false);
  });

  it.each(['renew', 'release'] as const)('%s Redis hatasını çağırana taşır', async method => {
    const error = new Error('Redis unavailable');
    evalScript.mockRejectedValue(error);
    await expect(service[method](lock)).rejects.toBe(error);
  });
});
