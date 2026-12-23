import { HealthModule } from '@mini-pms/health';
import { DataSource } from 'typeorm';
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AlarmsModule } from './alarms/alarms.module';
import { AlarmKafkaService } from './kafka/alarm-kafka.service';
import { AppController } from './app.controller';
import { AppService } from './app.service';

@Module({
  imports: [
    HealthModule.register({
      rabbitmq: true,
      kafka: true,
      postgres: DataSource,
    }),
    // forRoot() uygulamanın kullanacağı
    // temel bağlantı ayarlarını tanımlar.

    TypeOrmModule.forRoot({
      type: 'postgres',
      host: process.env.DB_HOST ?? '127.0.0.1',
      port: Number(process.env.DB_PORT ?? 5432),
      username: process.env.POSTGRES_USER,
      password: process.env.POSTGRES_PASSWORD,
      database: process.env.POSTGRES_DB,
      autoLoadEntities: true,
      synchronize: false,
      migrationsRun: false,
    }),

    // Alarm işlemlerini yöneten modülü uygulamaya dahil ediyoruz.
    AlarmsModule,
  ],

  controllers: [AppController],
  providers: [AppService, AlarmKafkaService],
})

// Uygulamamızın ana modülü.
export class AppModule {}
