import { Module } from '@nestjs/common';

import { ConfigModule, ConfigService } from '@nestjs/config';

import { RedisModule, type RedisModuleOptions } from '@mini-pms/redis';

import { CACHE_CONFIG_KEY, type GatewayCacheConfig } from './cache.config';

// NestJS'in sağladığı ConfigService üzerinden
// Redis yapılandırmasını güvenli şekilde oku.
function readGatewayCacheConfig(dependency: unknown): GatewayCacheConfig {
  if (!(dependency instanceof ConfigService)) {
    throw new Error('Gateway Redis factory requires ConfigService');
  }

  // Yapılandırma bulunamazsa uygulamayı
  // açıklayıcı bir hatayla durdur.
  return dependency.getOrThrow<GatewayCacheConfig>(CACHE_CONFIG_KEY);
}

// Redis bağlantı seçeneklerini hazırla.
function createRedisOptions(dependency: unknown): RedisModuleOptions {
  // Ortam değişkenlerinden hazırlanan ayarları al.
  const cacheConfig = readGatewayCacheConfig(dependency);

  return {
    options: {
      // Redis sunucusunun adresi.
      host: cacheConfig.redis.host,

      // Redis sunucusunun bağlantı portu.
      port: cacheConfig.redis.port,

      // Ana Redis bağlantısını uygulama
      // başlatıldığında kur.
      lazyConnect: false,
    },
  };
}

@Module({
  imports: [
    // Gateway uygulamasının ortak Redis bağlantısı.
    RedisModule.forRootAsync({
      imports: [ConfigModule],

      // Factory'nin ihtiyaç duyduğu bağımlılık.
      inject: [ConfigService],

      // Redis bağlantı seçeneklerini üret.
      useFactory: createRedisOptions,
    }),
  ],

  // Bu modülü import eden diğer modüllerin
  // RedisService'e erişebilmesini sağlar.
  exports: [RedisModule],
})
export class GatewayRedisModule {}
