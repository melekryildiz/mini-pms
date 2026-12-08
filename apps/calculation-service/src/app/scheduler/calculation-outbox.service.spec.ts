jest.mock('../queue/calculation-queue.module', () => ({
  CALCULATION_JOBS_CLIENT: 'CALCULATION_JOBS',
  CALCULATION_DEAD_LETTER_CLIENT: 'CALCULATION_DEAD_LETTER',
  CALCULATION_JOBS_DLQ: 'mpms.calculation.jobs.dead',
}));
jest.mock('@nestjs/typeorm', () => ({ InjectDataSource: () => () => undefined }));
jest.mock('node:timers/promises', () => ({ setTimeout: jest.fn() }));
import { Logger } from '@nestjs/common';
import type { ClientProxy } from '@nestjs/microservices';
import type { DataSource } from 'typeorm';
import { setTimeout as sleep } from 'node:timers/promises';
import { NEVER, of, Subject, throwError } from 'rxjs';
import { CalculationOutboxService } from './calculation-outbox.service';

const flush = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
const message = { id: '25', event_id: '550e8400-e29b-41d4-a716-446655440000', payload: { jobId: '101' } };
describe('CalculationOutboxService', () => {
  let query: jest.Mock;
  let transaction: jest.Mock;
  let emit: jest.Mock;
  let close: jest.Mock;
  let deadLetterEmit: jest.Mock;
  let deadLetterClose: jest.Mock;
  let service: CalculationOutboxService;
  let waits: Array<() => void>;
  beforeEach(() => {
    waits = [];
    query = jest.fn().mockResolvedValue([]);
    transaction = jest.fn(async (_isolation, fn) => fn({ query }));
    emit = jest.fn().mockReturnValue(of(undefined));
    close = jest.fn();
    deadLetterEmit = jest.fn().mockReturnValue(of(undefined));
    deadLetterClose = jest.fn();
    service = new CalculationOutboxService(
      { transaction } as unknown as DataSource,
      { emit, close } as unknown as ClientProxy,
      { emit: deadLetterEmit, close: deadLetterClose } as unknown as ClientProxy,
    );
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    (sleep as jest.Mock).mockReset().mockImplementation((_delay, _value, { signal }) => new Promise((resolve, reject) => {
      const abort = () => reject(new Error('Aborted'));
      if (signal.aborted) { abort(); return; }
      signal.addEventListener('abort', abort, { once: true });
      waits.push(() => { signal.removeEventListener('abort', abort); resolve(undefined); });
    }));
  });
  afterEach(async () => {
    await service.beforeApplicationShutdown();
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('bekleyen kayıt yoksa gönderim yapmaz', async () => {
    await expect(service.publishPending()).resolves.toBe(0);
    expect(query).toHaveBeenCalledTimes(1);
    expect(emit).not.toHaveBeenCalled();
  });
  it('broker onayından önce published_at yazmaz; mesaj kimliğini korur', async () => {
    query.mockResolvedValueOnce([message]);
    const confirmation = new Subject<void>();
    emit.mockReturnValue(confirmation);
    const task = service.publishPending(1);
    await flush();
    expect(query).toHaveBeenCalledTimes(1);
    expect(emit).toHaveBeenCalledWith('calculation.execute', expect.objectContaining({
      data: message.payload, options: { persistent: true, messageId: message.event_id },
    }));
    confirmation.next(); confirmation.complete();
    await expect(task).resolves.toBe(1);
    expect(query.mock.calls[1][1]).toEqual(['25']);
  });
  it('FAILED kaydını hata kuyruğu client’ıyla gönderir', async () => {
    const payload = { jobId: '101', reason: 'Lease expired' };
    query.mockResolvedValueOnce([
      { ...message, destination: 'mpms.calculation.jobs.dead', payload },
    ]);

    await expect(service.publishPending(1)).resolves.toBe(1);
    expect(emit).not.toHaveBeenCalled();
    expect(deadLetterEmit).toHaveBeenCalledWith(
      'calculation.failed',
      expect.objectContaining({ data: payload }),
    );
    expect(query.mock.calls[1][1]).toEqual(['25']);
  });

  it('broker hatasında published_at yazmaz ve hatayı taşır', async () => {
    query.mockResolvedValueOnce([message]);
    const error = new Error('Broker unavailable');
    emit.mockReturnValue(throwError(() => error));
    await expect(service.publishPending(1)).rejects.toBe(error);
    expect(query).toHaveBeenCalledTimes(1);
  });
  it('broker onayı gelmezse beş saniyede hata verir; gönderildi işaretlemez', async () => {
    jest.useFakeTimers();
    query.mockResolvedValueOnce([message]);
    emit.mockReturnValue(NEVER);
    const assertion = expect(service.publishPending(1)).rejects.toMatchObject({ name: 'TimeoutError' });
    await jest.advanceTimersByTimeAsync(5000);
    await assertion;
    expect(query).toHaveBeenCalledTimes(1);
  });
  it.each([0, -1, 1.5, 101])('geçersiz gönderim limitini reddeder: %s', async limit => {
    await expect(service.publishPending(limit)).rejects.toThrow();
    expect(transaction).not.toHaveBeenCalled();
  });
  it('yavaş tur bitmeden yeni tur başlatmaz', async () => {
    let finish!: (value: number) => void;
    const first = new Promise<number>(resolve => { finish = resolve; });
    const publish = jest.spyOn(service, 'publishPending').mockReturnValueOnce(first).mockResolvedValue(0);
    try {
      service.onModuleInit();
      await flush();
      expect(publish).toHaveBeenCalledTimes(1);
      expect(sleep).not.toHaveBeenCalled();
      finish(0); await flush();
      expect(publish).toHaveBeenCalledTimes(1);
      expect(sleep).toHaveBeenCalledWith(1000, undefined, expect.anything());
      waits.shift()!(); await flush();
      expect(publish).toHaveBeenCalledTimes(2);
    } finally { finish(0); }
  });
  it('hatalı turun ardından bir saniye bekleyip yeniden dener', async () => {
    const publish = jest.spyOn(service, 'publishPending').mockRejectedValueOnce(new Error('Unavailable')).mockResolvedValue(0);
    service.onModuleInit(); await flush();
    expect(publish).toHaveBeenCalledTimes(1);
    waits.shift()!(); await flush();
    expect(publish).toHaveBeenCalledTimes(2);
  });
  it('kapanışta devam eden gönderimi bekler, sonraki mesaja geçmez', async () => {
    query.mockResolvedValueOnce([message]);
    const confirmation = new Subject<void>();
    emit.mockReturnValue(confirmation);
    service.onModuleInit(); await flush();
    let stopped = false;
    const shutdown = service.beforeApplicationShutdown().then(() => { stopped = true; });
    await flush(); expect(stopped).toBe(false);
    confirmation.next(); confirmation.complete();
    await shutdown;
    expect(transaction).toHaveBeenCalledTimes(1);
    expect(stopped).toBe(true);
    await service.onApplicationShutdown();
    expect(close).toHaveBeenCalledTimes(1);
    expect(deadLetterClose).toHaveBeenCalledTimes(1);
  });
  it('uyku sırasında kapanınca yeni tur başlatmaz', async () => {
    const publish = jest.spyOn(service, 'publishPending').mockResolvedValue(0);
    service.onModuleInit(); await flush();
    await service.beforeApplicationShutdown();
    expect(publish).toHaveBeenCalledTimes(1);
  });
});
