import { RealtimeNotificationService } from './realtime-notification.service';
import {
  Injectable,
  Logger,
  OnModuleInit,
  OnModuleDestroy,
} from '@nestjs/common';

// Projemizde mevcut olan ortak Redis servisi.
import { RedisService } from '@mini-pms/redis';

import { REALTIME_CHANNELS, type RealtimeChannel } from './realtime.constants';

// Ortak Redis servisinin döndürdüğü client tipi.
type RedisClient = ReturnType<RedisService['getClient']>;

@Injectable()
export class RealtimeRedisService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(RealtimeRedisService.name);

  // Normal Redis komutları ve publish işlemleri
  // için mevcut bağlantıyı kullanacağız.
  private readonly publisher: RedisClient;

  // Sadece abonelik işlemleri için kullanılacak
  // ayrı Redis bağlantısı.
  private readonly subscriber: RedisClient;

  constructor(
    redisService: RedisService,
    private readonly notificationService: RealtimeNotificationService,
  ) {
    // Mevcut ortak Redis bağlantısını al.
    this.publisher = redisService.getClient();

    // Aynı Redis ayarlarıyla ayrı bir bağlantı oluştur.
    this.subscriber = this.publisher.duplicate({
      lazyConnect: true,
    });
  }

  // NestJS modülü başlatıldığında çalışır.
  async onModuleInit(): Promise<void> {
    // Redis bağlantı hatalarını dinle.
    this.subscriber.on('error', () => {
      this.logger.error('Redis subscriber connection error');
    });

    // Redis üzerinden gelen mesajları dinle.
    this.subscriber.on('message', (channel: string, message: string) => {
      this.handleMessage(channel, message);
    });

    // Subscriber bağlantısını başlat.
    await this.subscriber.connect();

    // Her replika tanımlı tüm bildirim kanallarını dinler.
    await this.subscriber.subscribe(...Object.values(REALTIME_CHANNELS));

    this.logger.log('Realtime Redis subscriptions initialized');
  }

  // Diğer Gateway replikalarına mesaj yayınla.
  async publish(channel: RealtimeChannel, payload: object): Promise<number> {
    // JavaScript nesnesini JSON string'e dönüştür.
    const message = JSON.stringify(payload);

    // Mesajı belirtilen Redis kanalına gönder.
    return this.publisher.publish(channel, message);
  }

  // Redis'ten gelen mesajları karşılar.
  private handleMessage(channel: string, message: string): void {
    this.notificationService.dispatch(channel, message);
  }

  // NestJS modülü kapatılırken çalışır.
  async onModuleDestroy(): Promise<void> {
    try {
      // Abonelikleri kaldır.
      if (this.subscriber.status === 'ready') {
        await this.subscriber.unsubscribe();
      }
    } finally {
      // Yalnızca kendi oluşturduğumuz bağlantıyı kapat.
      this.subscriber.disconnect();
    }
  }
}
