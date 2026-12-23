import { CorrelationSerializer } from '@mini-pms/observability';
import { Module } from '@nestjs/common';
import { ClientsModule, Transport } from '@nestjs/microservices';

@Module({
  imports: [
    ClientsModule.register([
      {
        // Scheduler ve worker aynı NestJS client'ını kullanır.
        name: 'UNIT_SERVICE',
        transport: Transport.RMQ,
        options: {
          serializer: new CorrelationSerializer(),
          urls: [
            process.env.RABBITMQ_URL ??
              'amqp://mpms:mpms_dev_password@localhost:5672',
          ],
          queue: 'mpms.unit',
          queueOptions: { durable: true },
        },
      },
    ]),
  ],
  exports: [ClientsModule],
})
export class UnitServiceClientModule {}
