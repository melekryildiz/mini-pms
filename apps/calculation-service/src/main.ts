import { observe } from '@mini-pms/observability';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app/app.module';
import {
  calculationRpcTransport,
  calculationWorkerTransport,
} from './app/queue/calculation-queue.module.js';

async function bootstrap() {
  const app = await NestFactory.create(AppModule, { bufferLogs: true });
  observe(app, 'calculation-service');
  // SIGTERM / Ctrl+C geldiğinde kapanış metotlarını çalıştır.
  app.enableShutdownHooks();
  // Outbox'ın gönderdiği hesaplama işlerini dinle.
  app.connectMicroservice(calculationWorkerTransport(), {
    inheritAppConfig: true,
  });
  // Gateway'in yeniden hesaplama RPC isteklerini dinle.
  app.connectMicroservice(calculationRpcTransport(), {
    inheritAppConfig: true,
  });
  await app.startAllMicroservices();
  const globalPrefix = 'api';
  app.setGlobalPrefix(globalPrefix, { exclude: ['health', 'health/live'] });
  const port = process.env.CALCULATION_SERVICE_PORT || process.env.PORT || 3005;
  await app.listen(port);
  Logger.log(
    `🚀 Application is running on: http://localhost:${port}/${globalPrefix}`,
  );
}

bootstrap();
