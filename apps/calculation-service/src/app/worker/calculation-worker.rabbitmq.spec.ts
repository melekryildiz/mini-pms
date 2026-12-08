import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import type { INestMicroservice } from '@nestjs/common';
import {
  ClientProxyFactory,
  Transport,
  type RmqOptions,
} from '@nestjs/microservices';
import { Test } from '@nestjs/testing';
import { firstValueFrom, timeout } from 'rxjs';

import {
  CALCULATION_PROCESSOR,
  CalculationWorkerController,
} from './calculation-worker.controller';
import { CalculationWorkerStore } from './calculation-worker-store.service';

const amqp = require('amqplib') as typeof import('amqplib');
const describeRabbitMq =
  process.env.RUN_CALCULATION_RMQ_TEST === '1' ? describe : describe.skip;

describeRabbitMq('Calculation worker RabbitMQ bağlantısı', () => {
  it('başarılı teslimatı ACK eder ve geçersiz mesajı DLQ’ya yönlendirir', async () => {
    const queue = `mpms.calculation.test.${randomUUID()}`;
    const exchange = `${queue}.dlx`;
    const deadQueue = `${queue}.dead`;
    const url =
      process.env.RABBITMQ_URL ??
      'amqp://mpms:mpms_dev_password@localhost:5672';

    const transport: RmqOptions = {
      transport: Transport.RMQ,
      options: {
        urls: [url],
        queue,
        queueOptions: {
          durable: false,
          arguments: { 'x-dead-letter-exchange': exchange },
        },
        noAck: false,
        prefetchCount: 1,
      },
    };

    const job = { id: '101', claimed_by: randomUUID() };
    const outcome = { status: 'COMPLETED', persist: jest.fn() };
    const store = {
      claim: jest.fn().mockResolvedValue(job),
      finish: jest.fn().mockResolvedValue(true),
    };
    const processor = { calculate: jest.fn().mockResolvedValue(outcome) };

    // Use Node's loader for the real RMQ driver and its ESM dependency.
    const nativeModule = process.getBuiltinModule(
      'node:module',
    ) as typeof import('node:module');
    const nativeRequire = nativeModule.createRequire(__filename);
    const loader = require('@nestjs/common/utils/load-package.util');
    const loadPackage = loader.loadPackage;
    const restoreLoader = jest
      .spyOn(loader, 'loadPackage')
      .mockImplementation((name, context, load) =>
        name === 'amqp-connection-manager'
          ? nativeRequire('amqp-connection-manager')
          : loadPackage(name, context, load),
      );
    let connection: Awaited<ReturnType<typeof amqp.connect>> | undefined;
    let publisher: ReturnType<typeof ClientProxyFactory.create> | undefined;
    let app: INestMicroservice | undefined;

    try {
      connection = await amqp.connect(url);
      // Nest'in direct reply-to consumer'ı auto-ack gerektirir.
      publisher = ClientProxyFactory.create({
        ...transport,
        options: { ...transport.options, noAck: true },
      });
      const admin = await connection.createChannel();
      await admin.assertExchange(exchange, 'fanout', { durable: false });
      await admin.assertQueue(deadQueue, { durable: false });
      await admin.bindQueue(deadQueue, exchange, '');

      const moduleRef = await Test.createTestingModule({
        controllers: [CalculationWorkerController],
        providers: [
          { provide: CalculationWorkerStore, useValue: store },
          { provide: CALCULATION_PROCESSOR, useValue: processor },
        ],
      }).compile();
      app = moduleRef.createNestMicroservice(transport);
      await app.listen();

      for (const jobId of [job.id, 'abc']) {
        await firstValueFrom(
          publisher.emit('calculation.execute', { jobId }).pipe(timeout(5_000)),
        );
      }

      // Prefetch 1 ile broker ikinci mesajı ilk teslimat kapanınca verebilir.
      // DLQ'da ikinci mesajı görmek hem ACK'i hem NACK yönlendirmesini ölçer.
      const deadline = Date.now() + 5_000;
      let rejected = await admin.get(deadQueue, { noAck: true });
      while (!rejected && Date.now() < deadline) {
        await sleep(25);
        rejected = await admin.get(deadQueue, { noAck: true });
      }

      expect(store.claim).toHaveBeenCalledTimes(1);
      expect(store.claim).toHaveBeenCalledWith(job.id);
      expect(processor.calculate).toHaveBeenCalledWith(job);
      expect(store.finish).toHaveBeenCalledWith(job, outcome);
      expect(rejected && JSON.parse(rejected.content.toString())).toMatchObject(
        {
          pattern: 'calculation.execute',
          data: { jobId: 'abc' },
        },
      );
      expect(
        rejected && rejected.properties.headers?.['x-death']?.[0],
      ).toMatchObject({
        queue,
        reason: 'rejected',
      });
    } finally {
      try {
        await Promise.all([publisher?.close(), app?.close()]);
      } finally {
        try {
          if (connection) {
            const cleanup = await connection.createChannel();
            await cleanup.deleteQueue(queue);
            await cleanup.deleteQueue(deadQueue);
            await cleanup.deleteExchange(exchange);
          }
        } finally {
          restoreLoader.mockRestore();
          await connection?.close();
        }
      }
    }
  }, 20_000);
});
