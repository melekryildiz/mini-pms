import { CorrelationSerializer } from '@mini-pms/observability';
import { Module } from '@nestjs/common';
import { ClientsModule, Transport } from '@nestjs/microservices';
import type { RmqOptions } from '@nestjs/microservices';

export const CALCULATION_JOBS_CLIENT = 'CALCULATION_JOBS';
export const CALCULATION_JOBS_DLX = 'mpms.calculation.jobs.dlx';
export const CALCULATION_JOBS_DLQ = 'mpms.calculation.jobs.dead';
export const CALCULATION_DEAD_LETTER_CLIENT = 'CALCULATION_DEAD_LETTER';

function jobQueueOptions(): NonNullable<RmqOptions['options']> {
  return {
    urls: [
      process.env.RABBITMQ_URL ??
        'amqp://mpms:mpms_dev_password@localhost:5672',
    ],
    queue: 'mpms.calculation.jobs',
    queueOptions: {
      durable: true,
      arguments: {
        'x-dead-letter-exchange': CALCULATION_JOBS_DLX,
      },
    },
  };
}

export function calculationWorkerTransport(): RmqOptions {
  const prefetchCount = Number(process.env.CALCULATION_WORKER_PREFETCH ?? 1);
  if (
    !Number.isSafeInteger(prefetchCount) ||
    prefetchCount < 1 ||
    prefetchCount > 65535
  ) {
    throw new Error('CALCULATION_WORKER_PREFETCH 1 ile 65535 arasında olmalı.');
  }

  return {
    transport: Transport.RMQ,
    options: { ...jobQueueOptions(), noAck: false, prefetchCount },
  };
}
export function calculationRpcTransport(): RmqOptions {
  return {
    transport: Transport.RMQ,
    options: {
      // İş kuyruğuyla aynı RabbitMQ broker'ına bağlanıyoruz.
      urls: [
        process.env.RABBITMQ_URL ??
          'amqp://mpms:mpms_dev_password@localhost:5672',
      ],

      // Gateway'in calculation.recalculateUnit isteği bu kuyruğa gelir.
      queue: 'mpms.calculation.rpc', //işi planlayan servis, iş kuyruğuna eklemeden önce bu RPC kuyruğunda birim ve ay doğrulaması yapar.
      queueOptions: { durable: true },

      // Unit Service RPC'sindeki gibi manuel teslimat onayı kullanmıyoruz.
      // Gateway'e gönderilen başarı yanıtı yine DB commit'ini bekler.
      noAck: true,
    },
  };
}

@Module({
  imports: [
    ClientsModule.register([
      {
        name: CALCULATION_JOBS_CLIENT,
        transport: Transport.RMQ,
        options: {
          serializer: new CorrelationSerializer(),
          ...jobQueueOptions(),
          persistent: true,
        },
      },
      {
        name: CALCULATION_DEAD_LETTER_CLIENT,
        transport: Transport.RMQ,
        options: {
          serializer: new CorrelationSerializer(),
          urls: jobQueueOptions().urls,
          queue: CALCULATION_JOBS_DLQ,
          persistent: true,
          queueOptions: { durable: true },
        },
      },
    ]),
  ],
  exports: [ClientsModule],
})
export class CalculationQueueModule {}
