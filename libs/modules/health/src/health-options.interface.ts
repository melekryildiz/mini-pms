import type { Type } from '@nestjs/common';
type ExistingProbe = Type<{ check(): Promise<{ status: string }> }>;
// Uygulamanın kaydettiği provider token'larını alarak aynı bağlantıları kullan.
export interface HealthModuleOptions {
  postgres?: Type<{ query(sql: string): Promise<unknown> }>;
  redis?: ExistingProbe;
  neo4j?: ExistingProbe;
  rabbitmq?: boolean;
  kafka?: boolean;
  keycloak?: boolean;
  jsreport?: boolean;
}
export const HEALTH_OPTIONS = Symbol('HEALTH_OPTIONS');
