import { HealthModule } from '@mini-pms/health';
import { DataSource } from 'typeorm';
import { RedisHealthService } from '@mini-pms/redis';
import { ReportsModule } from './reports/reports.module';
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { AppController } from './app.controller';
import { AppService } from './app.service';

@Module({
  imports: [
    HealthModule.register({
      rabbitmq: true,
      kafka: true,
      postgres: DataSource,
      redis: RedisHealthService,
      jsreport: true,
    }),
    ReportsModule,
    // Report Service'in PostgreSQL bağlantısını oluşturuyoruz.
    TypeOrmModule.forRoot({
      // Kullanacağımız veritabanı türü.
      type: 'postgres',

      // Veritabanı bağlantı adresi.
      host: process.env.DB_HOST ?? '127.0.0.1',

      port: Number(process.env.DB_PORT ?? 5432),

      // PostgreSQL bağlantı bilgileri.
      username: process.env.POSTGRES_USER,
      password: process.env.POSTGRES_PASSWORD,
      database: process.env.POSTGRES_DB,

      // Feature modüllerinde kaydedilen entity'leri
      // otomatik olarak bağlantıya dahil eder.
      autoLoadEntities: true,

      // Veritabanı şemasını migration'larla yönetiyoruz.
      synchronize: false,

      // Servis başladığında migration'ları
      // otomatik olarak çalıştırmıyoruz.
      migrationsRun: false,
    }),
  ],

  controllers: [AppController],

  providers: [AppService],
})
export class AppModule {}
