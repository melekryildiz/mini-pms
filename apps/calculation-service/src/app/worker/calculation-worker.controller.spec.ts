jest.mock('./calculation-worker-store.service', () => ({
  CalculationWorkerStore: class {},
}));
jest.mock('node:timers/promises', () => ({
  setTimeout: jest.fn(),
}));

import type { RmqContext } from '@nestjs/microservices';
import { setTimeout as sleep } from 'node:timers/promises';
import type { CalculationWorkerStore } from './calculation-worker-store.service';
import { CalculationWorkerController } from './calculation-worker.controller';

describe('CalculationWorkerController', () => {
  const job = { id: '101', claimed_by: 'owner' };
  const outcome = { status: 'COMPLETED', persist: jest.fn() };
  const message = {};
  const channel = { ack: jest.fn(), nack: jest.fn() };
  const context = {
    getChannelRef: () => channel,
    getMessage: () => message,
  } as unknown as RmqContext;

  const store = {
    claim: jest.fn(),
    exists: jest.fn(),
    finish: jest.fn(),
    fail: jest.fn(),
    renewLease: jest.fn(),
  };
  const processor = { calculate: jest.fn() };
  const controller = new CalculationWorkerController(
    store as unknown as CalculationWorkerStore,
    processor,
  );

  beforeEach(() => {
    jest.resetAllMocks();
    store.claim.mockResolvedValue(job);
    store.renewLease.mockResolvedValue(true);
    (sleep as jest.Mock).mockImplementation(
      jest.requireActual('node:timers/promises').setTimeout,
    );
    processor.calculate.mockResolvedValue(outcome);
  });

  it('sonuç kaydı tamamlandıktan sonra ACK verir', async () => {
    store.finish.mockImplementation(async () => {
      expect(channel.ack).not.toHaveBeenCalled();
      return true;
    });

    await controller.execute({ jobId: '101' }, context);
    expect(store.finish).toHaveBeenCalledWith(job, outcome);
    expect(channel.ack).toHaveBeenCalledWith(message);
    expect(store.renewLease).not.toHaveBeenCalled();
  });

  it.each([true, false])('yenileme sonucu %s iken yalnız geçerli sahip sonucu yazar', async (ownsLease) => {
    (sleep as jest.Mock).mockResolvedValueOnce(undefined);
    store.renewLease.mockImplementation(async () => {
      finishCalculation(outcome);
      return ownsLease;
    });
    let finishCalculation!: (value: typeof outcome) => void;
    processor.calculate.mockReturnValue(new Promise<typeof outcome>((resolve) => {
      finishCalculation = resolve;
    }));

    await controller.execute({ jobId: '101' }, context);

    expect(sleep).toHaveBeenCalledWith(30_000, undefined, {
      signal: expect.any(AbortSignal),
    });
    expect(store.renewLease).toHaveBeenCalledTimes(1);
    expect(store.renewLease).toHaveBeenCalledWith(job);
    if (ownsLease) expect(store.finish).toHaveBeenCalledWith(job, outcome);
    else expect(store.finish).not.toHaveBeenCalled();
    expect(channel.ack).toHaveBeenCalledWith(message);
  });

  it('hesap hatasının outbox işlemi tamamlandıktan sonra ACK verir', async () => {
    processor.calculate.mockRejectedValue(new Error('hesap hatası'));
    store.fail.mockImplementation(async () => {
      expect(channel.ack).not.toHaveBeenCalled();
      return true;
    });

    await controller.execute({ jobId: '101' }, context);
    expect(store.fail).toHaveBeenCalledWith(job, 'hesap hatası');
    expect(channel.ack).toHaveBeenCalledWith(message);
  });

  it('geçersiz kimliği DB sorgusu yapmadan reddeder', async () => {
    await controller.execute({ jobId: '9223372036854775808' }, context);
    expect(store.claim).not.toHaveBeenCalled();
    expect(channel.nack).toHaveBeenCalledWith(message, false, false);
  });

  it('mevcut job için tekrar teslimi ACK ile kapatır', async () => {
    store.claim.mockResolvedValue(undefined);
    store.exists.mockResolvedValue(true);

    await controller.execute({ jobId: '101' }, context);
    expect(processor.calculate).not.toHaveBeenCalled();
    expect(channel.ack).toHaveBeenCalledWith(message);
  });

  it('olmayan job kimliğini dead-letter için reddeder', async () => {
    store.claim.mockResolvedValue(undefined);
    store.exists.mockResolvedValue(false);

    await controller.execute({ jobId: '101' }, context);
    expect(channel.nack).toHaveBeenCalledWith(message, false, false);
  });
});
