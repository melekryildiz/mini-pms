import { HealthModule } from '@mini-pms/health';
import { DataSource } from 'typeorm';
import { RedisHealthService } from '@mini-pms/redis';
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { AppController } from './app.controller';
import { AppService } from './app.service';
import { JobsModule } from './jobs/jobs.module.js';
import { SchedulerModule } from './scheduler/scheduler.module.js';
import { WorkerModule } from './worker/worker.module.js';
import { ReportsModule } from './reports/reports.module.js';
@Module({
  imports: [
    HealthModule.register({
      rabbitmq: true,
      kafka: true,
      postgres: DataSource,
      redis: RedisHealthService,
    }),
    // Uygulamanın PostgreSQL bağlantısını oluşturur.
    // Ortam değişkenlerini başlatma komutu yükleyecek.
    TypeOrmModule.forRoot({
      type: 'postgres',

      host: process.env.DB_HOST ?? '127.0.0.1',
      port: Number(process.env.DB_PORT ?? 5432),

      username: process.env.POSTGRES_USER,
      password: process.env.POSTGRES_PASSWORD,
      database: process.env.POSTGRES_DB,

      // forFeature ile kaydedilen entity'leri bağlantıya dahil et.
      autoLoadEntities: true,

      // Şemayı entity'ye bakarak otomatik değiştirme.
      // Tablo değişikliklerini migration ile yapıyoruz.
      synchronize: false,

      // Her replika açılışta migration çalıştırmasın.
      // Migration ayrı bir komutla uygulanır.
      migrationsRun: false,
    }),

    // İşlerle ilgili entity ve servisleri uygulamaya dahil eder.
    JobsModule,
    SchedulerModule,
    WorkerModule,
    ReportsModule,
  ],

  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
