jest.mock('@nestjs/microservices', () => ({
  ...jest.requireActual('@nestjs/microservices'),
  ClientsModule: { register: jest.fn(() => class MockClientsModule {}) },
}));

import { ClientsModule, Transport } from '@nestjs/microservices';
import {
  CALCULATION_DEAD_LETTER_CLIENT,
  CALCULATION_JOBS_CLIENT,
  CALCULATION_JOBS_DLQ,
  CALCULATION_JOBS_DLX,
  calculationWorkerTransport,
} from './calculation-queue.module';

describe('calculationWorkerTransport', () => {
  const originalPrefetch = process.env.CALCULATION_WORKER_PREFETCH;

  afterEach(() => {
    if (originalPrefetch === undefined) {
      delete process.env.CALCULATION_WORKER_PREFETCH;
    } else {
      process.env.CALCULATION_WORKER_PREFETCH = originalPrefetch;
    }
  });

  it('kuyruğu manuel ACK ve varsayılan prefetch 1 ile dinler', () => {
    delete process.env.CALCULATION_WORKER_PREFETCH;
    expect(calculationWorkerTransport()).toMatchObject({
      transport: Transport.RMQ,
      options: {
        queue: 'mpms.calculation.jobs',
        noAck: false,
        prefetchCount: 1,
        queueOptions: {
          durable: true,
          arguments: { 'x-dead-letter-exchange': CALCULATION_JOBS_DLX },
        },
      },
    });
  });

  it('üretici ve tüketici aynı kuyruk argümanlarını kullanır', () => {
    const options = calculationWorkerTransport().options;
    expect(ClientsModule.register).toHaveBeenCalledWith([
      expect.objectContaining({
        name: CALCULATION_JOBS_CLIENT,
        transport: Transport.RMQ,
        options: expect.objectContaining({
          queue: options?.queue,
          queueOptions: options?.queueOptions,
          persistent: true,
        }),
      }),
      expect.objectContaining({
        name: CALCULATION_DEAD_LETTER_CLIENT,
        transport: Transport.RMQ,
        options: expect.objectContaining({
          queue: CALCULATION_JOBS_DLQ,
          queueOptions: { durable: true },
          persistent: true,
        }),
      }),
    ]);
  });

  it('prefetch değerini ortamdan okur', () => {
    process.env.CALCULATION_WORKER_PREFETCH = '4';
    expect(calculationWorkerTransport().options?.prefetchCount).toBe(4);
  });

  it.each(['0', '-1', '2.5', 'bozuk', '65536'])(
    'geçersiz prefetch değerini reddeder (%s)',
    (value) => {
      process.env.CALCULATION_WORKER_PREFETCH = value;
      expect(calculationWorkerTransport).toThrow('CALCULATION_WORKER_PREFETCH');
    },
  );
});
