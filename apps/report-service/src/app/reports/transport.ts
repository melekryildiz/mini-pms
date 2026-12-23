import { Transport, type RmqOptions } from '@nestjs/microservices';
export function reportTransport(queue: string, worker = false): RmqOptions {
  const { RABBITMQ_URL, RABBITMQ_USER, RABBITMQ_PASSWORD } = process.env;
  if (!RABBITMQ_URL && (!RABBITMQ_USER || !RABBITMQ_PASSWORD))
    throw new Error('RabbitMQ ayarları eksik');
  const url =
    RABBITMQ_URL ||
    'amqp://' +
      encodeURIComponent(RABBITMQ_USER!) +
      ':' +
      encodeURIComponent(RABBITMQ_PASSWORD!) +
      '@localhost:5672';
  return {
    transport: Transport.RMQ,
    options: {
      urls: [url],
      queue,
      queueOptions: { durable: true },
      persistent: true,
      noAck: !worker,
      ...(worker ? { prefetchCount: 2 } : {}),
    },
  };
}
