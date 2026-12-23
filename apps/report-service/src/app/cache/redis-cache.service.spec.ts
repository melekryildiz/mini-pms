import type { RedisService } from '@mini-pms/redis';
import { RedisCacheService } from './redis-cache.service';

jest.mock('@mini-pms/redis', () => ({ RedisService: class {} }), {
  virtual: true,
});

describe('Rapor türü önbelleği', () => {
  const get = jest.fn(),
    set = jest.fn(),
    load = jest.fn();
  const cache = new RedisCacheService({ get, set } as unknown as RedisService);
  const read = () => cache.resolve('MONTHLY_REACTIVE', load);
  beforeEach(() => {
    jest.resetAllMocks();
    load.mockResolvedValue('7');
  });
  it('geçerli hit için SQL çalıştırmaz', async () => {
    get.mockResolvedValue('3');
    expect(await read()).toBe('3');
    expect(load).not.toHaveBeenCalled();
  });
  it('50 eş zamanlı isteği tek sorguda birleştirir ve TTL verir', async () => {
    get.mockResolvedValue(null);
    expect(await Promise.all(Array.from({ length: 50 }, read))).toEqual(
      Array(50).fill('7'),
    );
    expect(load).toHaveBeenCalledTimes(1);
    expect(set).toHaveBeenCalledWith(
      'mpms:report:type:MONTHLY_REACTIVE',
      '7',
      3600,
    );
  });
  it('Redis kesildiğinde veritabanına döner, hatalı promise saklamaz', async () => {
    get.mockRejectedValue(new Error('offline'));
    load.mockRejectedValueOnce(new Error('db'));
    await expect(read()).rejects.toThrow('db');
    expect(await read()).toBe('7');
  });
  it('bozuk cache ve yazma hatası talebi engellemez', async () => {
    get.mockResolvedValue('-1');
    set.mockRejectedValue(new Error('offline'));
    expect(await read()).toBe('7');
  });
});
