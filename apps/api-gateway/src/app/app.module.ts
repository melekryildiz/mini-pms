import { CorrelationSerializer } from '@mini-pms/observability';
import { HealthModule } from '@mini-pms/health';
import { RedisHealthService } from '@mini-pms/redis';
import { ReportRequestsController } from './reports/report-requests.controller';
import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { GatewayRedisModule } from './config/gateway-redis.module';

import { ClientsModule, Transport } from '@nestjs/microservices';
import { APP_GUARD } from '@nestjs/core';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
// Ortak JWT doğrulama servisini sağlayan modül.
import { AuthModule } from '../auth/auth.module';
import { RealtimeModule } from './realtime/realtime.module';

// Gateway'in genel controller ve service dosyaları.
import { AppController } from './app.controller';
import { AppService } from './app.service';

// Organization Unit HTTP endpointleri.
import { UnitsController } from './units/units.controller';
import { UnitsService } from './units/units.service';
import { UnitCacheService } from './units/unit-cache.service';

// Device HTTP endpointleri.
import { DevicesController } from './devices/devices.controller';
import { DevicesService } from './devices/devices.service';

// Reactive Limit HTTP endpointleri.
import { ReactiveLimitsController } from './reactive-limits/reactive-limits.controller.js';
import { ReactiveLimitsService } from './reactive-limits/reactive-limits.service.js';
import { RolesGuard } from '../auth/roles.guard';
import { CalculationsController } from './calculations/calculations.controller.js';
import { AlarmsController } from './alarms/alarms.controller.js';

import { AuthController } from '../auth/auth.controller';
import { gatewayCacheConfig } from './config/cache.config';

@Module({
  imports: [
    HealthModule.register({
      rabbitmq: true,
      kafka: true,
      keycloak: true,
      redis: RedisHealthService,
    }),
    /**
     * Environment değerlerini tipli gatewayCacheConfig nesnesine dönüştürür.
     */
    ConfigModule.forRoot({
      isGlobal: true,
      cache: true,
      load: [gatewayCacheConfig],
    }),

    // Gateway genelinde ortak Redis bağlantısını kullan.
    GatewayRedisModule,

    // Her hedef kuyruğu için ayrı RPC client; hata/timeout yönetimi ortaktır.
    ClientsModule.register([
      {
        name: 'REPORT_SERVICE',
        transport: Transport.RMQ,
        options: {
          serializer: new CorrelationSerializer(),
          urls: [
            process.env.RABBITMQ_URL ??
              'amqp://' +
                encodeURIComponent(process.env.RABBITMQ_USER ?? '') +
                ':' +
                encodeURIComponent(process.env.RABBITMQ_PASSWORD ?? '') +
                '@localhost:5672',
          ],
          queue: 'mpms.report',
          queueOptions: { durable: true },
        },
      },
      {
        // Alarm Service aynı kuyrukta alarm.ack ve alarm.close komutlarını dinler.
        name: 'ALARM_SERVICE',
        transport: Transport.RMQ,
        options: {
          serializer: new CorrelationSerializer(),
          urls: [
            process.env.RABBITMQ_URL ??
              'amqp://mpms:mpms_dev_password@localhost:5672',
          ],
          queue: 'mpms.alarm.rpc',
          queueOptions: { durable: true },
        },
      },
      {
        // Service'lerde @Inject('UNIT_SERVICE') ile kullanılır.
        name: 'UNIT_SERVICE',

        // Mesajlaşma protokolü olarak RabbitMQ kullanıyoruz.
        transport: Transport.RMQ,

        options: {
          serializer: new CorrelationSerializer(),
          // RabbitMQ bağlantı adresi.
          urls: [
            process.env.RABBITMQ_URL ??
              'amqp://mpms:mpms_dev_password@localhost:5672',
          ],

          // Unit Service'in dinlediği kuyruk.
          queue: 'mpms.unit',

          // Kuyruğun broker yeniden başladığında
          // tanımının korunmasını sağlar.
          queueOptions: {
            durable: true,
          },
        },
      },
      {
        name: 'INGESTION_SERVICE',
        transport: Transport.RMQ,
        options: {
          serializer: new CorrelationSerializer(),
          urls: [
            process.env.RABBITMQ_URL ??
              'amqp://mpms:mpms_dev_password@localhost:5672',
          ],
          queue: 'mpms.instant',
          queueOptions: { durable: true },
        },
      },
      {
        // Yeniden hesaplama ve rapor RPC istekleri için Calculation Service client'ı.
        name: 'CALCULATION_SERVICE',
        transport: Transport.RMQ,
        options: {
          serializer: new CorrelationSerializer(),
          urls: [
            process.env.RABBITMQ_URL ??
              'amqp://mpms:mpms_dev_password@localhost:5672',
          ],
          queue: 'mpms.calculation.rpc',
          queueOptions: { durable: true },
        },
      },
    ]),
    AuthModule,
    RealtimeModule,
  ],

  // HTTP isteklerini karşılayan controller'lar.
  controllers: [
    AppController,
    UnitsController,
    DevicesController,
    AuthController,
    ReactiveLimitsController,
    CalculationsController,
    AlarmsController,
    ReportRequestsController,
  ],

  // Controller'ların kullandığı servisler.
  providers: [
    AppService,
    UnitsService,
    // Unit detay cache key, TTL, JSON ve invalidation işlemlerini yönetir.
    UnitCacheService,
    DevicesService,
    ReactiveLimitsService,

    // Önce JWT doğrulanır.
    {
      provide: APP_GUARD,
      useClass: JwtAuthGuard,
    },

    // Sonra kullanıcının rolü kontrol edilir.
    {
      provide: APP_GUARD,
      useClass: RolesGuard,
    },
  ],
})
export class AppModule {}
