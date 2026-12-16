import { Test } from '@nestjs/testing';
import { RedisModule, RedisService } from '@mini-pms/redis';
import type { ClientProxy } from '@nestjs/microservices';
import type { MeasurementEvent } from '@mini-pms/contracts';
import { MeasurementLatestService } from './measurement-latest.service';

function measurement(deviceId: string, hour: string): MeasurementEvent {
  return {
    deviceId,
    periodStart: `2026-01-01T${hour}:00.000Z`,
  } as MeasurementEvent;
}

describe('MeasurementLatestService pipeline', () => {
  let evalCommand: jest.Mock;
  let exec: jest.Mock;
  let pipeline: jest.Mock;
  let close: jest.Mock;
  let service: MeasurementLatestService;
  beforeEach(() => {
    evalCommand = jest.fn();
    exec = jest.fn();
    pipeline = jest.fn(() => ({ eval: evalCommand, exec }));
    close = jest.fn().mockResolvedValue(undefined);
    service = new MeasurementLatestService(
      { getClient: () => ({ pipeline }) } as unknown as RedisService,
      { close } as unknown as ClientProxy,
    );
  });
  it('kapanışta Unit Service RPC clientını kapatır', async () => {
    await service.onApplicationShutdown();
    expect(close).toHaveBeenCalledTimes(1);
  });
  it('boş listede Redis isteği göndermez', async () => {
    await expect(service.updateManyIfNewer([])).resolves.toBe(0);
    expect(pipeline).not.toHaveBeenCalled();
  });
  it('her cihazın en yeni dönemini bir pipeline ile gönderir', async () => {
    exec.mockResolvedValueOnce([
      [null, 1],
      [null, 0],
    ]);
    const newest = measurement('3', '10:30');
    await expect(
      service.updateManyIfNewer([
        measurement('3', '10:00'),
        newest,
        measurement('3', '10:15'),
        measurement('4', '10:00'),
      ]),
    ).resolves.toBe(1);
    expect(pipeline).toHaveBeenCalledTimes(1);
    expect(evalCommand).toHaveBeenCalledTimes(2);
    expect(evalCommand.mock.calls[0].slice(1)).toEqual([
      1,
      'mpms:measurement:latest:3',
      String(Date.parse(newest.periodStart)),
      JSON.stringify(newest),
      'ws:instant',
    ]);
    expect(exec).toHaveBeenCalledTimes(1);
  });
  it('aynı dönem tekrarında ilk ölçümü seçer', async () => {
    exec.mockResolvedValueOnce([[null, 1]]);
    const first = measurement('3', '10:00');
    await service.updateManyIfNewer([first, { ...first, eventId: 'other' }]);
    expect(evalCommand.mock.calls[0][4]).toBe(JSON.stringify(first));
  });
  it.each([null, [], [[null, 2]]])(
    'eksik veya geçersiz sonuçta hata verir: %j',
    async (result) => {
      exec.mockResolvedValueOnce(result);
      await expect(
        service.updateManyIfNewer([measurement('3', '10:00')]),
      ).rejects.toThrow();
    },
  );
  it('pipeline komutlarından birinin hatasını yutmaz', async () => {
    const error = new Error('Redis failure');
    exec.mockResolvedValueOnce([
      [null, 1],
      [error, null],
    ]);
    await expect(
      service.updateManyIfNewer([
        measurement('3', '10:00'),
        measurement('4', '10:00'),
      ]),
    ).rejects.toBe(error);
  });
});

// Yalnızca geçici, izole Redis konteynerinin portuyla çalıştır.
const port = process.env.MEASUREMENT_TEST_REDIS_PORT;
const redisTest = port ? it : it.skip;
redisTest(
  'yalnızca güncellenen sayaçların son değerini ws:instant kanalına yayınlar',
  async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        RedisModule.forRoot({
          options: { host: '127.0.0.1', port: Number(port) },
        }),
      ],
    }).compile();
    const redis = moduleRef.get(RedisService);
    const client = redis.getClient();
    const subscriber = client.duplicate();
    const service = new MeasurementLatestService(redis, {} as ClientProxy);
    const id = String(Date.now());
    const second = String(Number(id) + 1);
    const key = 'mpms:measurement:latest:' + id;
    const messages: string[] = [];
    try {
      await service.updateIfNewer(measurement(id, '10:15'));
      subscriber.on('message', (_, data) => messages.push(data));
      await subscriber.subscribe('ws:instant');
      const times = ['10:00', '10:15', '10:30', '10:30', '10:45'];
      const results = [];
      for (const time of times)
        results.push(await service.updateIfNewer(measurement(id, time)));
      expect(results).toEqual([false, false, true, false, true]);
      const last = measurement(id, '10:45');
      expect(await client.hget(key, 'measurement')).toBe(JSON.stringify(last));
      const newest = measurement(second, '11:15');
      expect(
        await service.updateManyIfNewer([
          measurement(id, '10:30'),
          newest,
          measurement(second, '11:00'),
          newest,
        ]),
      ).toBe(1);
      // PONG gelene kadar önceki yayınlar abone tarafından okunmuş olur.
      await subscriber.ping();
      expect(messages.map((data) => JSON.parse(data))).toEqual([
        measurement(id, '10:30'),
        last,
        newest,
      ]);
      expect(
        await client.hget('mpms:measurement:latest:' + second, 'measurement'),
      ).toBe(JSON.stringify(newest));
    } finally {
      subscriber.disconnect();
      await moduleRef.close();
    }
  },
);
