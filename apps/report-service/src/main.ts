import { NestFactory } from '@nestjs/core';
import { AppModule } from './app/app.module';
import { reportTransport } from './app/reports/transport';
async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  app.enableShutdownHooks();
  // RPC yanıtları kısa sürer. Render işlerini ayrı kuyrukta manuel onayla.
  app.connectMicroservice(reportTransport('mpms.report'));
  app.connectMicroservice(reportTransport('mpms.report.jobs', true));
  await app.startAllMicroservices();
  app.setGlobalPrefix('api');
  await app.listen(process.env.REPORT_SERVICE_PORT || process.env.PORT || 3007);
}
void bootstrap();
