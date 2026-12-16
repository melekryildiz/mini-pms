import type { INestApplication } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { Kafka, logLevel } from 'kafkajs';
import { setTimeout as delay } from 'node:timers/promises';
import { JwtTokenService } from '../../auth/jwt-token.service';
import { gatewayCacheConfig } from '../config/cache.config';
import { RealtimeModule } from './realtime.module';
import { RealtimeRedisService } from './realtime-redis.service';

jest.mock('jose', () => ({}));

// Test yalnızca geçici, boş Kafka ve Redis örneklerinde çalıştırılır.
const integration =
  process.env.RUN_REALTIME_KAFKA_INTEGRATION === '1' ? it : it.skip;
integration(
  'delivers Kafka notifications per authorized socket across two gateways',
  async () => {
    const broker = process.env.KAFKA_BROKERS;
    if (
      !broker ||
      !/^127\.0\.0\.1:\d+$/.test(broker) ||
      !process.env.REDIS_PORT ||
      process.env.REDIS_HOST !== '127.0.0.1'
    )
      throw Error('Isolated local brokers required');
    const kafka = new Kafka({ brokers: [broker], logLevel: logLevel.NOTHING });
    const admin = kafka.admin();
    const producer = kafka.producer();
    const apps: INestApplication[] = [];
    const sockets: WebSocket[] = [];
    const received: unknown[][] = [[], [], []];
    const topic = 'mpms.alarm.event';
    const calculation = {
      eventId: 'c1',
      jobId: '12',
      unitId: '101',
      jobType: 'ENERGY_CALCULATION',
      periodStart: '2026-01-01T00:00:00Z',
      status: 'COMPLETED',
      attemptCount: 1,
      completedAt: '2026-01-02T00:00:00Z',
    };
    const alarm = { alarmId: '456', unitId: '101', status: 'OPEN' };
    const report = {
      reportRequestId: '42',
      userId: 'melek',
      status: 'COMPLETED',
    };
    try {
      await admin.connect();
      expect(
        await admin.createTopics({
          topics: [
            { topic, numPartitions: 3 },
            { topic: 'mpms.calculation.result', numPartitions: 3 },
            { topic: 'mpms.report.completed', numPartitions: 1 },
          ],
        }),
      ).toBe(true);
      await producer.connect();
      for (let i = 0; i < 2; i++) {
        const moduleRef = await Test.createTestingModule({
          imports: [
            ConfigModule.forRoot({
              isGlobal: true,
              ignoreEnvFile: true,
              load: [gatewayCacheConfig],
            }),
            RealtimeModule,
          ],
        })
          .overrideProvider(JwtTokenService)
          .useValue({
            verifyToken: async (sub: string) => ({
              sub,
              exp: Date.now() / 1000 + 120,
              realm_access: { roles: ['viewer'] },
              unit_ids: sub === 'other' ? ['102'] : ['101'],
            }),
          })
          .compile();
        apps.push(moduleRef.createNestApplication());
      }
      await Promise.all(apps.map((app) => app.listen(0, '127.0.0.1')));
      const publishes = apps.map((app) =>
        jest.spyOn(app.get(RealtimeRedisService), 'publish'),
      );
      await Promise.all(
        ['melek', 'ahmet', 'other'].map(async (token, i) => {
          const url = await apps[i % 2].getUrl();
          const ws = new WebSocket(
            url.replace('http:', 'ws:') +
              '/socket.io/?EIO=4&transport=websocket',
          );
          sockets.push(ws);
          await new Promise<void>((resolve, reject) => {
            const timer = setTimeout(
              () => reject(Error('Handshake timeout')),
              5000,
            );
            ws.onmessage = ({ data }) => {
              const frame = String(data);
              if (frame.startsWith('0'))
                ws.send('40/realtime,' + JSON.stringify({ token }));
              if (frame === '2') ws.send('3');
              if (frame.startsWith('40/realtime,')) {
                clearTimeout(timer);
                resolve();
              }
              if (frame.startsWith('42/realtime,'))
                received[i].push(
                  JSON.parse(frame.slice('42/realtime,'.length)),
                );
            };
          });
        }),
      );
      // fromBeginning:false için ilk mesajdan önce partition konumlarının belirlenmesini bekle.
      await delay(1000);
      await producer.send({
        topic: 'mpms.calculation.result',
        messages: [{ key: '101', value: JSON.stringify(calculation) }],
      });
      await producer.send({
        topic,
        messages: [{ key: '101', value: JSON.stringify(alarm) }],
      });
      await producer.send({
        topic: 'mpms.report.completed',
        messages: [{ key: '42', value: JSON.stringify(report) }],
      });
      for (
        let i = 0;
        i < 100 && (received[0].length < 3 || received[1].length < 2);
        i++
      )
        await delay(100);
      await delay(250);
      expect(publishes.flatMap((p) => p.mock.calls)).toHaveLength(3);
      expect(received[0]).toHaveLength(3);
      for (const messages of received.slice(0, 2))
        expect(messages).toContainEqual(['calculation.result', calculation]);
      expect(received[0]).toContainEqual(['alarm', alarm]);
      expect(received[0]).toContainEqual([
        'report.status',
        { reportRequestId: '42', status: 'COMPLETED' },
      ]);
      expect(received[1]).toHaveLength(2);
      expect(received[1]).toContainEqual(['alarm', alarm]);
      expect(received[2]).toEqual([]);
    } finally {
      sockets.forEach((s) => s.close());
      await Promise.all([
        ...apps.map((app) => app.close()),
        admin.disconnect(),
        producer.disconnect(),
      ]);
    }
  },
  60000,
);
