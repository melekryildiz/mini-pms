import { observe } from '@mini-pms/observability';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { Transport, type MicroserviceOptions } from '@nestjs/microservices';

import { AppModule } from './app/app.module';

// Uygulamanın başlangıç fonksiyonu.
// PostgreSQL bağlantısı AppModule üzerinden,
// RabbitMQ bağlantısı burada başlatılır.

async function bootstrap() {
  const app = await NestFactory.create(AppModule, { bufferLogs: true });
  observe(app, 'alarm-service');

  // Uygulama SIGTERM veya Ctrl+C ile kapatıldığında
  // NestJS yaşam döngüsü metotlarının çalışmasını sağla.

  app.enableShutdownHooks();

  app.connectMicroservice<MicroserviceOptions>(
    {
      // RabbitMQ iletişim yöntemini seçiyoruz.
      transport: Transport.RMQ,

      options: {
        urls: [
          process.env.RABBITMQ_URL ??
            'amqp://mpms:mpms_dev_password@localhost:5672',
        ],

        queue: 'mpms.alarm.rpc',

        queueOptions: {
          // RabbitMQ yeniden başlatıldığında
          // kuyruk tanımının korunmasını sağlar.
          durable: true,
        },

        // RabbitMQ mesajı tüketiciye teslim ettiğinde
        // broker seviyesinde onaylanmış kabul eder.
        //
        // RPC cevabı ise servis metodu tamamlandıktan
        // sonra gönderilecektir.
        noAck: true,
      },
    },
    { inheritAppConfig: true },
  );

  // connectMicroservice ile tanımlanan bütün
  // mikroservis bağlantılarını başlat.

  await app.startAllMicroservices();

  Logger.log('RabbitMQ: listening on mpms.alarm.rpc');

  const globalPrefix = 'api';

  app.setGlobalPrefix(globalPrefix, { exclude: ['health', 'health/live'] });

  const port = process.env.ALARM_SERVICE_PORT || process.env.PORT || 3006;

  // HTTP sunucusunu başlat.

  await app.listen(port);

  // Uygulamanın erişilebilir olduğu adresi logla.

  Logger.log(
    `Alarm Service running on http://localhost:${port}/${globalPrefix}`,
  );
}

// Uygulamayı başlat.
bootstrap();
