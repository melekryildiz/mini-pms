import { ConfigModule } from '@nestjs/config';
import { Test, type TestingModule } from '@nestjs/testing';
import { RedisService } from '@mini-pms/redis';
import { JwtTokenService } from '../../auth/jwt-token.service';
import { gatewayCacheConfig } from '../config/cache.config';
import { GatewayRedisModule } from '../config/gateway-redis.module';
import { RealtimeRedisService } from './realtime-redis.service';
import { RealtimeKafkaService } from './realtime-kafka.service';
import { RealtimeModule } from './realtime.module';
import { RealtimeGateway } from './realtime.gateway';
import { REALTIME_CHANNELS } from './realtime.constants';

jest.mock('jose', () => ({}));

// Yalnızca izole Redis üzerinde çalıştır. Test gerçek kanallara yayın yapar.
const integration =
  process.env.RUN_REALTIME_REDIS_INTEGRATION === '1' ? describe : describe.skip;

integration('RealtimeModule Redis integration', () => {
  const modules: TestingModule[] = [];
  const replicas: RealtimeRedisService[] = [];
  const targets = [jest.fn(), jest.fn()];
  const emits = [jest.fn(), jest.fn()];
  const subscribers: ReturnType<RedisService['getClient']>[] = [];

  beforeAll(async () => {
    for (let i = 0; i < 2; i++) {
      const moduleRef = await Test.createTestingModule({
        imports: [
          ConfigModule.forRoot({
            isGlobal: true,
            ignoreEnvFile: true,
            load: [gatewayCacheConfig],
          }),
          GatewayRedisModule,
          RealtimeModule,
        ],
      })
        // Redis testi başlatılırken gerçek Kafka grubuna katılma.
        .overrideProvider(RealtimeKafkaService)
        .useValue({})
        .overrideProvider(JwtTokenService)
        .useValue({})
        .compile();
      modules.push(moduleRef);
      const clients = moduleRef.get(RedisService, { each: true });
      expect(clients).toHaveLength(1);
      const redis = moduleRef.get(RealtimeRedisService);
      expect(redis['publisher']).toBe(clients[0].getClient());
      expect(redis['subscriber']).not.toBe(redis['publisher']);
      // Redis ve yönlendirme gerçek, yalnızca Socket.IO çıkışını gözlemle.
      targets[i].mockReturnValue({ emit: emits[i] });
      Object.assign(moduleRef.get(RealtimeGateway), {
        server: { to: targets[i] },
      });
      await moduleRef.init();
      replicas.push(redis);
      subscribers.push(redis['subscriber']);
    }
  });

  afterAll(async () => {
    await Promise.all(modules.map((m) => m.close()));
  });

  const instant = {
    deviceId: '7',
    organizationUnitId: '101',
    periodStart: '2026-01-01T00:00:00Z',
  };
  const alarm = { alarmId: '456', unitId: '101', status: 'OPEN' };
  const report = { reportRequestId: '42', status: 'COMPLETED' };
  it.each([
    {
      channel: REALTIME_CHANNELS.INSTANT,
      payload: instant,
      room: 'unit:101',
      event: 'instant',
      expected: instant,
    },
    {
      channel: REALTIME_CHANNELS.ALARM,
      payload: alarm,
      room: 'unit:101',
      event: 'alarm',
      expected: alarm,
    },
    {
      channel: REALTIME_CHANNELS.REPORT,
      payload: { ...report, userId: 'melek', internal: 'private' },
      room: 'user:melek',
      event: 'report.status',
      expected: report,
    },
  ])(
    'routes $channel once per replica',
    async ({ channel, payload, room, event, expected }) => {
      for (const mock of [...targets, ...emits]) mock.mockClear();
      const messages = subscribers.map(
        (client) =>
          new Promise((resolve) => {
            client.once('message', (name, data) =>
              resolve([name, JSON.parse(data)]),
            );
          }),
      );
      expect(await replicas[0].publish(channel, payload)).toBe(2);
      await expect(Promise.all(messages)).resolves.toEqual([
        [channel, payload],
        [channel, payload],
      ]);
      for (const i of [0, 1]) {
        expect(targets[i].mock.calls).toEqual([[room]]);
        expect(emits[i].mock.calls).toEqual([[event, expected]]);
      }
    },
  );
});
