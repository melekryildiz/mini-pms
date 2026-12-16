import { Kafka, type EachMessageHandler } from 'kafkajs';
import { RealtimeKafkaService } from './realtime-kafka.service';
import type { RealtimeRedisService } from './realtime-redis.service';

jest.mock('jose', () => ({}));
jest.mock('kafkajs', () => ({ Kafka: jest.fn() }));

describe('RealtimeKafkaService', () => {
  const publish = jest.fn();
  const consumer = {
    connect: jest.fn(),
    subscribe: jest.fn(),
    run: jest.fn(),
    disconnect: jest.fn(),
  };
  const createConsumer = jest.fn(() => consumer);
  let service: RealtimeKafkaService;
  let receive: EachMessageHandler;
  beforeEach(async () => {
    jest.clearAllMocks();
    (Kafka as jest.Mock).mockImplementation(() => ({
      consumer: createConsumer,
    }));
    service = new RealtimeKafkaService({
      publish,
    } as unknown as RealtimeRedisService);
    await service.onApplicationBootstrap();
    receive = consumer.run.mock.calls[0][0].eachMessage;
  });

  function deliver(topic: string, value: string | null) {
    return receive({
      topic,
      partition: 0,
      message: {
        offset: '42',
        value: value === null ? null : Buffer.from(value),
      },
    } as Parameters<EachMessageHandler>[0]);
  }

  it('shares one group across replicas and disconnects on shutdown', async () => {
    expect(createConsumer).toHaveBeenCalledWith(
      expect.objectContaining({
        groupId: 'mpms-gateway',
        allowAutoTopicCreation: false,
      }),
    );
    expect(consumer.subscribe).toHaveBeenCalledWith({
      topics: [
        'mpms.alarm.event',
        'mpms.report.completed',
        'mpms.calculation.result',
      ],
      fromBeginning: false,
    });
    await service.onModuleDestroy();
    expect(consumer.disconnect).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['mpms.alarm.event', 'ws:alarm'],
    ['mpms.calculation.result', 'ws:calculation'],
    ['mpms.report.completed', 'ws:report'],
  ])('routes %s once', async (topic, channel) => {
    await deliver(topic, '{"eventId":"e1"}');
    expect(publish.mock.calls).toEqual([[channel, { eventId: 'e1' }]]);
  });

  it.each([null, '{', '[]', 'null', '42'])(
    'ignores invalid message %p',
    async (value) => {
      await deliver('mpms.alarm.event', value);
      expect(publish).not.toHaveBeenCalled();
    },
  );

  it('propagates Redis failures to KafkaJS', async () => {
    publish.mockRejectedValueOnce(new Error('Redis offline'));
    await expect(deliver('mpms.alarm.event', '{}')).rejects.toThrow(
      'Redis offline',
    );
  });
});
