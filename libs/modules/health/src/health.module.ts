import { Module, type DynamicModule } from '@nestjs/common';
import { TerminusModule } from '@nestjs/terminus';
import { HealthController } from './health.controller.js';
import {
  HEALTH_OPTIONS,
  type HealthModuleOptions,
} from './health-options.interface.js';
import { KafkaProbe, RabbitProbe } from './indicators/brokers.js';

@Module({})
export class HealthModule {
  static register(options: HealthModuleOptions): DynamicModule {
    return {
      module: HealthModule,
      imports: [TerminusModule],
      controllers: [HealthController],
      providers: [
        { provide: HEALTH_OPTIONS, useValue: options },
        ...(options.kafka ? [KafkaProbe] : []),
        ...(options.rabbitmq ? [RabbitProbe] : []),
      ],
    };
  }
}
