import type { DataSource } from 'typeorm';
import type { EachMessagePayload } from 'kafkajs';
import type { AlarmsService } from '../alarms/alarms.service';
import { AlarmKafkaService } from './alarm-kafka.service';

// Publisher beklemesini Jest'in sanal saatiyle ilerlet.
jest.mock('node:timers/promises', () => ({
  setTimeout: (ms: number) =>
    new Promise<void>((resolve) => setTimeout(resolve, ms)),
}));

const send = jest.fn(),
  commitOffsets = jest.fn(),
  consumeLimitExceeded = jest.fn();
const query = jest.fn();
let deliver: (p: Partial<EachMessagePayload>) => Promise<void>;

// Gerçek broker açmadan KafkaJS'e kaydedilen callback'i çalıştır.
jest.mock('kafkajs', () => ({
  Kafka: class {
    producer() {
      return { connect: jest.fn(), disconnect: jest.fn(), send };
    }
    consumer() {
      return {
        connect: jest.fn(),
        disconnect: jest.fn(),
        subscribe: jest.fn(),
        commitOffsets,
        run: ({ eachMessage }: { eachMessage: typeof deliver }) => {
          deliver = eachMessage;
        },
      };
    }
  },
}));

const valid = JSON.stringify({
  eventId: 'd664bd02-aa86-43e2-a9bb-5745a72c306e',
  unitId: '1',
  exceedanceId: '2',
  limitType: 'IMPORT',
  periodStart: '2026-12-15T09:00:00Z',
  periodType: 'INTERVAL',
  actualValue: '125',
  limitValue: '100',
});
const message = (raw: string) =>
  ({
    topic: 'mpms.limit.exceeded',
    partition: 0,
    message: {
      key: Buffer.from('1'),
      value: Buffer.from(raw),
      offset: '9007199254740993',
    },
  }) as EachMessagePayload;

describe('AlarmKafkaService', () => {
  let worker: AlarmKafkaService;
  beforeEach(async () => {
    jest.useFakeTimers();
    jest.resetAllMocks();
    query.mockResolvedValue([]);
    worker = new AlarmKafkaService(
      {
        transaction: (work: (tx: unknown) => unknown) => work({ query }),
      } as unknown as DataSource,
      { consumeLimitExceeded } as unknown as AlarmsService,
    );
    await worker.onModuleInit();
  });
  afterEach(async () => {
    const stopping = worker.onModuleDestroy();
    await jest.advanceTimersByTimeAsync(1000);
    await stopping;
    jest.useRealTimers();
  });
  it('DB işlemi tamamlanmadan offset ilerlemez, büyük offset hassasiyetini korur', async () => {
    consumeLimitExceeded.mockRejectedValueOnce(new Error('rollback'));
    await expect(deliver(message(valid))).rejects.toThrow('rollback');
    expect(commitOffsets).not.toHaveBeenCalled();
    await deliver(message(valid));
    expect(commitOffsets).toHaveBeenCalledWith([
      {
        topic: 'mpms.limit.exceeded',
        partition: 0,
        offset: '9007199254740994',
      },
    ]);
  });
  it('geçersiz mesajı DLQ onayından sonra tamamlar', async () => {
    send.mockRejectedValueOnce(new Error('DLQ'));
    await expect(deliver(message('{'))).rejects.toThrow('DLQ');
    expect(commitOffsets).not.toHaveBeenCalled();
    await deliver(message('{}'));
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({ topic: 'mpms.limit.exceeded.dlq', acks: -1 }),
    );
    expect(consumeLimitExceeded).not.toHaveBeenCalled();
    expect(commitOffsets).toHaveBeenCalledTimes(1);
  });
  it('outbox satırını Kafka onayından sonra işaretler ve eventId değerini korur', async () => {
    const row = {
      id: '10',
      event_id: 'e1',
      message_key: '1',
      payload: { status: 'OPEN' },
    };
    query.mockResolvedValueOnce([row]);
    let finish!: () => void;
    send.mockReturnValueOnce(
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
    );
    await jest.advanceTimersByTimeAsync(1000);
    expect(send).toHaveBeenCalledWith({
      topic: 'mpms.alarm.event',
      acks: -1,
      messages: [
        { key: '1', value: JSON.stringify({ ...row.payload, eventId: 'e1' }) },
      ],
    });
    expect(query).not.toHaveBeenCalledWith(
      expect.stringContaining('UPDATE mini_pms.event_outbox'),
      expect.anything(),
    );
    finish();
    await jest.advanceTimersByTimeAsync(0);
    expect(query).toHaveBeenCalledWith(
      expect.stringContaining('UPDATE mini_pms.event_outbox'),
      ['10'],
    );
  });
});
