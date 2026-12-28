import { Logger } from '@nestjs/common';
import { setTimeout as sleep } from 'node:timers/promises';
import { CalculationRecoveryService } from './calculation-recovery.service';
import type { CalculationWorkerStore } from './calculation-worker-store.service';

jest.mock('node:timers/promises', () => ({ setTimeout: jest.fn() }));
jest.mock('./calculation-worker-store.service.js', () => ({
  CalculationWorkerStore: class {},
}));

describe('CalculationRecoveryService', () => {
  afterEach(() => {
    jest.restoreAllMocks();
    jest.resetAllMocks();
  });

  it('geçici hatadan sonra bekler, tekrar tarar ve kapanışta beklemeyi keser', async () => {
    const error = jest
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
    const log = jest
      .spyOn(Logger.prototype, 'log')
      .mockImplementation(() => undefined);
    const recoverExpiredJobs = jest
      .fn()
      .mockRejectedValueOnce(new Error('timeout'))
      .mockResolvedValue(2);
    const service = new CalculationRecoveryService({
      recoverExpiredJobs,
    } as unknown as CalculationWorkerStore);
    const secondWait = new Promise<void>((ready) => {
      // İlk beklemeyi hemen bitir. İkinci beklemeyi yalnızca kapanış sinyali keser.
      jest
        .mocked(sleep)
        .mockResolvedValueOnce(undefined)
        .mockImplementationOnce(
          (_ms, _value, options) =>
            new Promise<never>((_, reject) => {
              options?.signal?.addEventListener(
                'abort',
                () => reject(new Error('aborted')),
                { once: true },
              );
              ready();
            }),
        );
    });
    service.onModuleInit();
    await secondWait;
    await service.beforeApplicationShutdown();
    expect(error).toHaveBeenCalledTimes(1);
    expect(sleep).toHaveBeenNthCalledWith(
      1,
      5000,
      undefined,
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
    expect(recoverExpiredJobs).toHaveBeenCalledTimes(2);
    expect(log).toHaveBeenCalledWith(expect.stringContaining('2 iş'));
  });

  it('kapanırken devam eden taramayı bekler ve tekrar başlatmaz', async () => {
    let finish!: (count: number) => void;
    const pending = new Promise<number>((resolve) => {
      finish = resolve;
    });
    const recoverExpiredJobs = jest.fn().mockReturnValue(pending);
    const service = new CalculationRecoveryService({
      recoverExpiredJobs,
    } as unknown as CalculationWorkerStore);
    service.onModuleInit();
    const stopped = jest.fn();
    const shutdown = service.beforeApplicationShutdown().then(stopped);
    await Promise.resolve();
    expect(stopped).not.toHaveBeenCalled();
    finish(0);
    await shutdown;
    expect(stopped).toHaveBeenCalledTimes(1);
    expect(sleep).not.toHaveBeenCalled();
    expect(recoverExpiredJobs).toHaveBeenCalledTimes(1);
  });
});
