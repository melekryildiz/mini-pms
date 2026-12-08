import { Module } from '@nestjs/common';

import { UnitServiceClientModule } from '../queue/unit-service-client.module.js';
import { CalculationIntervalReader } from './calculation-interval-reader.service.js';
import { CalculationMeterClient } from './calculation-meter-client.service.js';
import { CalculationRecoveryService } from './calculation-recovery.service.js';
import { CalculationWorkerStore } from './calculation-worker-store.service.js';

import {
  CALCULATION_PROCESSOR,
  CalculationWorkerController,
} from './calculation-worker.controller.js';
import { EnergyCalculationProcessor } from './energy-calculation-processor.service.js';

@Module({
  controllers: [CalculationWorkerController],
  imports: [UnitServiceClientModule],
  providers: [
    CalculationWorkerStore,
    CalculationRecoveryService,
    CalculationMeterClient,
    CalculationIntervalReader,
    EnergyCalculationProcessor,
    { provide: CALCULATION_PROCESSOR, useExisting: EnergyCalculationProcessor },
  ],
})
export class WorkerModule {}
