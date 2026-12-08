import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { RedisService } from '@mini-pms/redis';

// Bu nesne, alınmış bir kilidin kimliğini taşır.
// Sadece key yeterli değil; kilidin sahibini de bilmeliyiz.
export interface SchedulerLock {
  readonly key: string;
  readonly token: string;
}

const LOCK_TTL_MS = 60_000;

// Kontrol ve silme aynı Redis işlemi içinde gerçekleşir.
// Başkasının aldığı kilidi silemeyiz.
const RELEASE_SCRIPT = `
  if redis.call('GET', KEYS[1]) == ARGV[1] then
    return redis.call('DEL', KEYS[1])
  end

  return 0
`;

// İş üretimi uzarsa kilit süresini yenileyebiliriz.
// Yenilemeye yalnızca mevcut sahip izinlidir.
const RENEW_SCRIPT = `
  if redis.call('GET', KEYS[1]) == ARGV[1] then
    return redis.call('PEXPIRE', KEYS[1], ARGV[2])
  end

  return 0
`;

@Injectable()
export class SchedulerLockService {
  constructor(
    private readonly redisService: RedisService,
  ) {}

  async acquire(
    jobName: string,
    periodStart: Date,
  ): Promise<SchedulerLock | null> {
    const periodMs = periodStart.getTime();

    // Hatalı dönem için farklı veya anlamsız kilit anahtarı üretme.
    if (
      !jobName.trim() ||
      !Number.isFinite(periodMs) ||
      periodMs % (15 * 60 * 1000) !== 0
    ) {
      throw new Error('İş adı ve 15 dakikaya hizalı dönem gerekli.');
    }

    // Aynı iş ve dönem için bütün replikalar aynı key'i üretir.
    // UTC ISO kullanarak yerel saat farklarını önlüyoruz.
    const key =
      `lock:scheduler:${encodeURIComponent(jobName)}:` +
      periodStart.toISOString();

    // Her kilit alma denemesinin sahipliği farklıdır.
    const token = randomUUID();

    const result = await this.redisService.getClient().set(
      key,
      token,
      'PX',
      LOCK_TTL_MS,
      'NX',
    );

    // NX: Anahtar varsa üzerine yazma.
    // Başka replika kilidi aldıysa Redis null döndürür.
    if (result !== 'OK') {
      return null;
    }

    return { key, token };
  }
  //sahiplik devam ediyorsa süreyi uzatır.
  async renew(lock: SchedulerLock): Promise<boolean> {
    const result = await this.redisService.getClient().eval(
      RENEW_SCRIPT,
      1,
      lock.key,
      lock.token,
      String(LOCK_TTL_MS),
    );

    // false: Kilit bitmiş, silinmiş veya başka sahibin elinde.
    return result === 1;
  }
  //kilit hala bize aitse siler
  async release(lock: SchedulerLock): Promise<boolean> {
    const result = await this.redisService.getClient().eval(
      RELEASE_SCRIPT,
      1,
      lock.key,
      lock.token,
    );

    return result === 1;
  }
}