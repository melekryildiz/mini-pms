import { Injectable, Logger } from '@nestjs/common';
import { RedisService } from '@mini-pms/redis';
import type { ReportType } from '../reports/dto/create-report-request.dto';
import { isValidId } from '../reports/validators/report-request.validator';

@Injectable()
export class RedisCacheService {
  private readonly pending = new Map<ReportType, Promise<string>>();
  private readonly logger = new Logger(RedisCacheService.name);
  constructor(private readonly redis: RedisService) {}
  // Aynı instance'ta aynı tür için tek bir okuma yürüt.
  resolve(type: ReportType, load: () => Promise<string>): Promise<string> {
    const existing = this.pending.get(type);
    if (existing) return existing;
    const promise = this.read(type, load).finally(() =>
      this.pending.delete(type),
    );
    this.pending.set(type, promise);
    return promise;
  }
  private async read(type: ReportType, load: () => Promise<string>) {
    const key = 'mpms:report:type:' + type;
    try {
      const value = await this.redis.get(key);
      if (isValidId(value)) return value;
    } catch {
      this.logger.warn(
        'Redis okunamadı, rapor türü PostgreSQL üzerinden alınacak.',
      );
      return load();
    }
    const id = await load();
    try {
      await this.redis.set(key, id, 3600);
    } catch {
      this.logger.warn('Rapor türü önbelleğe yazılamadı.');
    }
    return id;
  }
}
