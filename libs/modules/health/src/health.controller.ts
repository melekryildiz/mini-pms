import {
  Controller,
  Get,
  Inject,
  SetMetadata,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import {
  HealthCheck,
  HealthCheckService,
  HealthIndicatorService,
  type HealthIndicatorFunction,
} from '@nestjs/terminus';
import {
  HEALTH_OPTIONS,
  type HealthModuleOptions,
} from './health-options.interface.js';
import { KafkaProbe, RabbitProbe } from './indicators/brokers.js';
import { keycloak, jsreport } from './indicators/http.js';
import { withTimeout } from './utils/with-timeout.js';

@Controller('health')
@SetMetadata('isPublic', true)
export class HealthController {
  private readonly checks: HealthIndicatorFunction[] = [];
  constructor(
    @Inject(HealthCheckService) private readonly health: HealthCheckService,
    @Inject(HealthIndicatorService)
    private readonly indicators: HealthIndicatorService,
    @Inject(ModuleRef) ref: ModuleRef,
    @Inject(HEALTH_OPTIONS) options: HealthModuleOptions,
  ) {
    const { postgres, redis, neo4j } = options;
    // Ortak modül, uygulama içindeki mevcut singleton bağlantıları bulur.
    if (postgres)
      this.add('postgres', async () => {
        await ref.get(postgres, { strict: false }).query('SELECT 1');
        return true;
      });
    if (redis)
      this.add(
        'redis',
        async () =>
          (await ref.get(redis, { strict: false }).check()).status === 'up',
      );
    if (neo4j)
      this.add(
        'neo4j',
        async () =>
          (await ref.get(neo4j, { strict: false }).check()).status === 'up',
      );
    if (options.rabbitmq)
      this.add('rabbitmq', () => ref.get(RabbitProbe).check());
    if (options.kafka) this.add('kafka', () => ref.get(KafkaProbe).check());
    if (options.keycloak) this.add('keycloak', keycloak);
    if (options.jsreport) this.add('jsreport', jsreport);
  }

  private add(name: keyof HealthModuleOptions, probe: () => Promise<boolean>) {
    // Eş zamanlı istekler ve zaman aşımına rağmen süren sorgular tek kontrolü paylaşır.
    let pending: Promise<boolean> | undefined;
    this.checks.push(async () => {
      const indicator = this.indicators.check(name);
      try {
        const ok = await withTimeout(
          () =>
            (pending ??= probe().finally(() => {
              pending = undefined;
            })),
        );
        return ok ? indicator.up() : indicator.down();
      } catch {
        return indicator.down();
      }
    });
  }

  @Get('live')
  live() {
    return { status: 'ok' };
  }

  @Get()
  @HealthCheck({ noCache: true })
  async check() {
    // Unit Service'in mevcut dependencies sözleşmesini koru.
    try {
      const result = await this.health.check(this.checks);
      return { status: result.status, dependencies: result.details };
    } catch (error) {
      if (!(error instanceof ServiceUnavailableException)) throw error;
      const { details } = error.getResponse() as { details?: unknown };
      throw new ServiceUnavailableException({
        status: 'degraded',
        dependencies: details,
      });
    }
  }
}
