import { Module } from '@nestjs/common';
import { RedisModule } from '@mini-pms/redis';
import { RedisCacheService } from './redis-cache.service';

@Module({
  imports: [
    RedisModule.forRoot({
      options: {
        host: process.env.REDIS_HOST ?? '127.0.0.1',
        port: Number(process.env.REDIS_PORT ?? 6379),
        // Redis toparlanırken rapor talepleri komut kuyruğunda beklemesin.
        lazyConnect: false,
        enableOfflineQueue: false,
        connectTimeout: 1000,
        commandTimeout: 250,
        maxRetriesPerRequest: 0,
      },
    }),
  ],
  providers: [RedisCacheService],
  exports: [RedisCacheService],
})
export class RedisCacheModule {}
