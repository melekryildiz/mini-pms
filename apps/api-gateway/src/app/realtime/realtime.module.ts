import { RealtimeNotificationService } from './realtime-notification.service';
import { Module } from '@nestjs/common';

import { AuthModule } from '../../auth/auth.module';

import { GatewayRedisModule } from '../config/gateway-redis.module';

import { RealtimeAuthService } from './realtime-auth.service';

import { RealtimeGateway } from './realtime.gateway';

import { RealtimeAccessService } from './realtime-access.service';

import { RealtimeRoomService } from './realtime-room.service';

import { RealtimeRedisService } from './realtime-redis.service';
import { RealtimeKafkaService } from './realtime-kafka.service';

@Module({
  imports: [
    // Ortak JWT doğrulama servisi.
    AuthModule,

    // Ortak Redis bağlantısı.
    GatewayRedisModule,
  ],

  providers: [
    // WebSocket bağlantı yönetimi.
    RealtimeGateway,

    // JWT kimlik doğrulaması.
    RealtimeAuthService,

    // Erişim yetkisi kontrolü.
    RealtimeAccessService,

    // Oda üyeliği yönetimi.
    RealtimeRoomService,

    // Redis Pub/Sub işlemleri.
    RealtimeRedisService,

    // Redis mesajlarını ilgili WebSocket odasına yönlendirir.
    RealtimeNotificationService,

    // Kafka olaylarını tüketip ilgili Redis kanalına yayınlar.
    RealtimeKafkaService,
  ],
})
export class RealtimeModule {}
