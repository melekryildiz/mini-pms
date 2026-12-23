import { Injectable, type OnModuleDestroy } from '@nestjs/common';
import { connect } from 'amqp-connection-manager';
import type { Admin } from 'kafkajs';

@Injectable()
export class RabbitProbe implements OnModuleDestroy {
  // Tek izleme bağlantısı, kuyruk açmaz ve iş mesajı göndermez.
  private readonly manager = connect(
    [
      process.env.RABBITMQ_URL ??
        'amqp://mpms:mpms_dev_password@localhost:5672',
    ],
    { connectionOptions: { timeout: 1800 } },
  );
  async check() {
    return this.manager.isConnected();
  }
  async onModuleDestroy() {
    await this.manager.close();
  }
}

@Injectable()
export class KafkaProbe implements OnModuleDestroy {
  private admin?: Admin;
  // Kafka kullanmayan Unit Service sürücüyü yüklemez.
  private async createAdmin() {
    const { Kafka, logLevel } = await import('kafkajs');
    return new Kafka({
      clientId: 'mpms-health',
      brokers: (process.env.KAFKA_BROKERS ?? 'localhost:9092')
        .split(',')
        .map((b) => b.trim()),
      logLevel: logLevel.NOTHING,
      connectionTimeout: 1500,
      requestTimeout: 1800,
      retry: { retries: 0 },
    }).admin();
  }
  // İlk kontrolde bağlan. Broker geç açılırsa sonraki kontrol tekrar dener.
  private ready = false;
  async check() {
    this.admin ??= await this.createAdmin();
    if (!this.ready) {
      await this.admin.connect();
      this.ready = true;
    }
    return (await this.admin.describeCluster()).brokers.length > 0;
  }
  async onModuleDestroy() {
    await this.admin?.disconnect();
  }
}
