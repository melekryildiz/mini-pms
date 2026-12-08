import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app/app.module';
import {
  calculationRpcTransport,
  calculationWorkerTransport,
} from './app/queue/calculation-queue.module.js';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  // SIGTERM / Ctrl+C geldiğinde kapanış metotlarını çalıştır.
  app.enableShutdownHooks();
  // Outbox'ın gönderdiği hesaplama işlerini dinle.
  app.connectMicroservice(calculationWorkerTransport());
  // Gateway'in yeniden hesaplama RPC isteklerini dinle.
  app.connectMicroservice(calculationRpcTransport());
  await app.startAllMicroservices();
  const globalPrefix = 'api';
  app.setGlobalPrefix(globalPrefix);
  const port = process.env.CALCULATION_SERVICE_PORT || process.env.PORT || 3005;
  await app.listen(port);
  Logger.log(
    `🚀 Application is running on: http://localhost:${port}/${globalPrefix}`,
  );
}

bootstrap();
