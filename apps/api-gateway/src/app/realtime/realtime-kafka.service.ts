import {
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnModuleDestroy,
} from '@nestjs/common';

import { Kafka, type Consumer, type EachMessagePayload } from 'kafkajs';

import { RealtimeRedisService } from './realtime-redis.service';

import {
  REALTIME_CHANNELS,
  REALTIME_KAFKA_GROUP,
  REALTIME_KAFKA_TOPICS,
  type RealtimeChannel,
} from './realtime.constants';

@Injectable()
export class RealtimeKafkaService
  implements OnApplicationBootstrap, OnModuleDestroy
{
  private readonly logger = new Logger(RealtimeKafkaService.name);

  private readonly consumer: Consumer;

  constructor(
    // Kafka'dan gelen mesajları Redis'e yayınlayacağız.
    private readonly redisService: RealtimeRedisService,
  ) {
    const kafka = new Kafka({
      // Kafka loglarında istemciyi tanımlamak için.
      clientId: 'mpms-api-gateway',

      brokers: (process.env.KAFKA_BROKERS ?? 'localhost:9092')
        .split(',')
        .map((broker) => broker.trim())
        .filter(Boolean),
    });

    // Aynı gruptaki Gateway replikaları
    // Kafka partition'larını paylaşacak.
    this.consumer = kafka.consumer({
      groupId: REALTIME_KAFKA_GROUP,

      // Yanlış topic adının otomatik oluşturulmasını engelle.
      allowAutoTopicCreation: false,
    });
  }

  // Bütün modüllerin başlangıç işlemleri tamamlandıktan
  // sonra Kafka tüketimini başlat.
  async onApplicationBootstrap(): Promise<void> {
    // Kafka broker'a bağlan.
    await this.consumer.connect();

    this.logger.log('Gateway Kafka consumer connected');

    // Alarm, rapor ve hesaplama topic'lerine abone ol.
    await this.consumer.subscribe({
      topics: [
        REALTIME_KAFKA_TOPICS.ALARM,
        REALTIME_KAFKA_TOPICS.REPORT,
        REALTIME_KAFKA_TOPICS.CALCULATION,
      ],

      // Kayıtlı offset yoksa yeni mesajlardan başla.
      fromBeginning: false,
    });

    // Mesajları tüketmeye başla.
    await this.consumer.run({
      // Offset yönetimini KafkaJS gerçekleştirir.
      autoCommit: true,

      // Her mesaj için handleMessage çalışır.
      eachMessage: async (payload) => {
        await this.handleMessage(payload);
      },
    });

    this.logger.log('Gateway Kafka consumer started');
  }

  // Kafka'dan gelen tek bir mesajı işler.
  private async handleMessage(payload: EachMessagePayload): Promise<void> {
    // Kafka mesajı ve kaynak bilgileri.
    const { topic, partition, message } = payload;

    // Boş mesajları işleme.
    if (!message.value) {
      this.logger.warn(`Empty Kafka message: ${topic}`);

      return;
    }

    // Mesajın yönlendirileceği Redis kanalını belirle.
    const channel = this.resolveChannel(topic);

    if (!channel) {
      this.logger.warn(`Unsupported Kafka topic: ${topic}`);

      return;
    }

    // Kafka mesajının içeriğini henüz bilmiyoruz.
    let data: unknown;

    try {
      // Buffer → String → JavaScript nesnesi.
      data = JSON.parse(message.value.toString('utf8'));
    } catch {
      // Bozuk JSON mesajının diğer mesajları
      // engellemesini önle.
      this.logger.warn(
        `Invalid Kafka JSON: ${topic}, ` +
          `partition=${partition}, ` +
          `offset=${message.offset}`,
      );

      return;
    }

    // Redis'e yalnızca nesne yapısındaki
    // mesajları yayınla.
    if (typeof data !== 'object' || data === null || Array.isArray(data)) {
      this.logger.warn(`Invalid Kafka payload: ${topic}`);

      return;
    }

    // Kafka mesajını yalnızca Redis'e gönder.
    await this.redisService.publish(channel, data);

    this.logger.debug(`Kafka event forwarded to ${channel}`);
  }

  // Kafka topic'ini Redis kanalına eşleştirir.
  private resolveChannel(topic: string): RealtimeChannel | undefined {
    switch (topic) {
      case REALTIME_KAFKA_TOPICS.ALARM:
        return REALTIME_CHANNELS.ALARM;

      case REALTIME_KAFKA_TOPICS.CALCULATION:
        return REALTIME_CHANNELS.CALCULATION;

      case REALTIME_KAFKA_TOPICS.REPORT:
        return REALTIME_CHANNELS.REPORT;

      default:
        return undefined;
    }
  }

  // Uygulama kapatılırken Kafka bağlantısını temizle.
  async onModuleDestroy(): Promise<void> {
    await this.consumer.disconnect();

    this.logger.log('Gateway Kafka consumer disconnected');
  }
}
