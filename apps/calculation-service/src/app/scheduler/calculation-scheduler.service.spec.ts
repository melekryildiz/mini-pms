jest.mock('@nestjs/microservices', () => ({
  ClientProxy: class ClientProxy {},
}));
jest.mock('../jobs/calculation-jobs.service', () => ({
  CalculationJobsService: class {},
}));
jest.mock('./scheduler-lock.service', () => ({
  SchedulerLockService: class {},
}));
jest.mock('../jobs/cron-job-definition.service', () => ({
  CronJobDefinitionService: class {},
}));
jest.mock('node:timers/promises', () => ({ setTimeout: jest.fn() }));
import { Logger } from '@nestjs/common';
import type { ClientProxy } from '@nestjs/microservices';
import type { CalculationJobsService } from '../jobs/calculation-jobs.service';
import type { CronJobDefinitionEntity } from '../jobs/entities/cron-job-definition.entity';
import type { CronJobDefinitionService } from '../jobs/cron-job-definition.service';
import { setTimeout as sleep } from 'node:timers/promises';
import type { SchedulerLockService } from './scheduler-lock.service';
import { NEVER, of, throwError } from 'rxjs';
import { CronJob } from 'cron';
import { CalculationSchedulerService } from './calculation-scheduler.service';

describe('Scheduler Unit Service RPC', () => {
  let send: jest.Mock;
  let close: jest.Mock;
  let service: CalculationSchedulerService;
  let locks: { acquire: jest.Mock; renew: jest.Mock; release: jest.Mock };
  let jobs: { createForPeriod: jest.Mock };
  let definitions: { findActive: jest.Mock };
  let waits: Array<() => void>;
  const flush = async () => {
    for (let i = 0; i < 30; i++) await Promise.resolve();
  };
  const lock = { key: 'test-period', token: 'test-owner' };
  const period = new Date('2026-01-01T00:00:00Z');
  const definition: CronJobDefinitionEntity = {
    id: '1',
    job_name: 'ENERGY_CALCULATION',
    schedule: '*/15 * * * *',
    description: null,
    metadata: { timezone: 'UTC', catchUpPeriods: 0 },
    is_active: true,
  };
  beforeEach(() => {
    send = jest.fn().mockReturnValue(of({ data: [{ id: '12' }], total: 1 }));
    close = jest.fn();
    locks = {
      acquire: jest.fn().mockResolvedValue(lock),
      renew: jest.fn().mockResolvedValue(true),
      release: jest.fn().mockResolvedValue(true),
    };
    jobs = { createForPeriod: jest.fn().mockResolvedValue(['101']) };
    definitions = { findActive: jest.fn().mockResolvedValue([]) };
    waits = [];
    (sleep as jest.Mock).mockReset().mockImplementation(
      (_delay, _value, { signal }) =>
        new Promise((resolve, reject) => {
          const abort = () => reject(new Error('Aborted'));
          if (signal.aborted) {
            abort();
            return;
          }
          signal.addEventListener('abort', abort, { once: true });
          waits.push(() => {
            signal.removeEventListener('abort', abort);
            resolve(undefined);
          });
        }),
    );
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    service = new CalculationSchedulerService(
      { send, close } as unknown as ClientProxy,
      locks as unknown as SchedulerLockService,
      jobs as unknown as CalculationJobsService,
      definitions as unknown as CronJobDefinitionService,
    );
  });

  describe('Açılış ve tanım yenileme döngüsü', () => {
    it('ilk okumayı hemen yapar ve ayarlar değişmezse timerı yeniden kurmaz', async () => {
      definitions.findActive.mockResolvedValue([definition]);
      const from = jest.spyOn(CronJob, 'from');
      service.onModuleInit();
      await flush();
      expect(definitions.findActive).toHaveBeenCalledTimes(1);
      expect(from).toHaveBeenCalledTimes(1);
      expect(sleep).toHaveBeenCalledWith(30000, undefined, expect.anything());
      waits.shift()!();
      await flush();
      expect(definitions.findActive).toHaveBeenCalledTimes(2);
      expect(from).toHaveBeenCalledTimes(1);
    });
    it('pasifleşen veya silinen tanım artık aktif listede yoksa timer durur', async () => {
      jest.useFakeTimers();
      jest.setSystemTime(new Date('2026-11-30T10:14:59Z'));
      const create = jest
        .spyOn(service, 'createJobsForDefinition')
        .mockResolvedValue([]);
      definitions.findActive
        .mockResolvedValueOnce([definition])
        .mockResolvedValueOnce([]);
      await service.refreshDefinitions();
      await service.refreshDefinitions();
      await jest.advanceTimersByTimeAsync(1000);
      expect(create).not.toHaveBeenCalled();
    });
    it('diğer servislerin iş tanımlarını kaydetmeye çalışmaz', async () => {
      definitions.findActive.mockResolvedValue([
        { ...definition, job_name: 'MONTHLY_REPORT' },
        definition,
      ]);
      const register = jest.spyOn(service, 'registerDefinition');
      await service.refreshDefinitions();
      expect(register).toHaveBeenCalledTimes(1);
      expect(register).toHaveBeenCalledWith(definition);
    });
    it('bozuk tanımdan sonra geçerli tanımı da kurar', async () => {
      definitions.findActive.mockResolvedValue([
        { ...definition, id: '2', schedule: 'invalid cron' },
        definition,
      ]);
      const register = jest.spyOn(service, 'registerDefinition');
      await service.refreshDefinitions();
      expect(register).toHaveBeenCalledTimes(2);
      expect(Logger.prototype.error).toHaveBeenCalled();
    });
    it('DB hatasından sonra sonraki turda yeniden dener', async () => {
      definitions.findActive
        .mockRejectedValueOnce(new Error('DB unavailable'))
        .mockResolvedValue([]);
      service.onModuleInit();
      await flush();
      expect(definitions.findActive).toHaveBeenCalledTimes(1);
      expect(Logger.prototype.error).toHaveBeenCalled();
      waits.shift()!();
      await flush();
      expect(definitions.findActive).toHaveBeenCalledTimes(2);
    });
    it('yavaş okuma tamamlanmadan başka yenileme turu başlatmaz', async () => {
      let finish!: (value: CronJobDefinitionEntity[]) => void;
      definitions.findActive.mockReturnValueOnce(
        new Promise((resolve) => {
          finish = resolve;
        }),
      );
      try {
        service.onModuleInit();
        await flush();
        expect(definitions.findActive).toHaveBeenCalledTimes(1);
        expect(sleep).not.toHaveBeenCalled();
      } finally {
        finish([]);
        await flush();
      }
    });
    it('kapanış devam eden okumayı bekler; geç gelen tanımla timer başlatmaz', async () => {
      let finish!: (value: CronJobDefinitionEntity[]) => void;
      definitions.findActive.mockReturnValueOnce(
        new Promise((resolve) => {
          finish = resolve;
        }),
      );
      service.onModuleInit();
      await flush();
      let stopped = false;
      const shutdown = service.beforeApplicationShutdown().then(() => {
        stopped = true;
      });
      const from = jest.spyOn(CronJob, 'from');
      try {
        await flush();
        expect(stopped).toBe(false);
      } finally {
        finish([definition]);
      }
      await shutdown;
      expect(from).not.toHaveBeenCalled();
      await service.registerDefinition(definition);
      expect(from).not.toHaveBeenCalled();
    });
    it('uyku sırasında kapanış yeni DB sorgusu başlatmaz', async () => {
      service.onModuleInit();
      await flush();
      await service.beforeApplicationShutdown();
      await service.refreshDefinitions();
      expect(definitions.findActive).toHaveBeenCalledTimes(1);
    });
  });
  afterEach(async () => {
    await service.beforeApplicationShutdown();
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  describe('DB tanımından cron kaydı', () => {
    beforeEach(() => {
      jest.useFakeTimers();
      jest.setSystemTime(new Date('2026-11-30T10:14:59.000Z'));
    });
    it('açılışta son dört tamamlanmış dönemi sırayla planlar', async () => {
      const setting = { ...definition, metadata: { timezone: 'UTC' } };
      const create = jest.spyOn(service, 'createJobsForDefinition').mockResolvedValue([]);
      await service.registerDefinition(setting);
      expect(create.mock.calls.map(([, date]) => date.toISOString())).toEqual([
        '2026-11-30T09:00:00.000Z',
        '2026-11-30T09:15:00.000Z',
        '2026-11-30T09:30:00.000Z',
        '2026-11-30T09:45:00.000Z',
      ]);
    });

    it('başarısız dönemi bir sonraki tetiklemede yeniden dener', async () => {
      const setting = {
        ...definition,
        metadata: { timezone: 'UTC', catchUpPeriods: 2 },
      };
      const create = jest.spyOn(service, 'createJobsForDefinition')
        .mockResolvedValueOnce([])
        .mockRejectedValueOnce(new Error('Veritabanına erişilemedi'))
        .mockResolvedValue([]);

      await service.registerDefinition(setting);
      await jest.advanceTimersByTimeAsync(1000);

      expect(create.mock.calls.map(([, date]) => date.toISOString())).toEqual([
        '2026-11-30T09:30:00.000Z',
        '2026-11-30T09:45:00.000Z',
        '2026-11-30T09:45:00.000Z',
        '2026-11-30T10:00:00.000Z',
      ]);
      expect(Logger.prototype.error).toHaveBeenCalledTimes(1);
    });

    it.each([-1, 97, 2.5, '4', null])('geçersiz telafi penceresini reddeder: %j', async (catchUpPeriods) => {
      await expect(service.registerDefinition({
        ...definition,
        metadata: { timezone: 'UTC', catchUpPeriods },
      })).rejects.toThrow('metadata.catchUpPeriods');
    });

    it('hemen iş üretmez; cron zamanı gelince son tamamlanan dönemi verir', async () => {
      const create = jest
        .spyOn(service, 'createJobsForDefinition')
        .mockResolvedValue([]);
      await service.registerDefinition(definition);
      expect(create).not.toHaveBeenCalled();
      await jest.advanceTimersByTimeAsync(1000);
      expect(create).toHaveBeenCalledTimes(1);
      expect(create).toHaveBeenCalledWith(
        definition,
        new Date('2026-11-30T10:00:00Z'),
      );
    });
    it('aynı ayarları tekrar okumak ikinci timer oluşturmaz', async () => {
      const from = jest.spyOn(CronJob, 'from');
      const create = jest
        .spyOn(service, 'createJobsForDefinition')
        .mockResolvedValue([]);
      await service.registerDefinition(definition);
      await service.registerDefinition({
        ...definition,
        description: 'Yeni açıklama',
      });
      expect(from).toHaveBeenCalledTimes(1);
      await jest.advanceTimersByTimeAsync(1000);
      expect(create).toHaveBeenCalledTimes(1);
    });
    it('ifade değişince eski timer durur; yeni zamanlama çalışır', async () => {
      const create = jest
        .spyOn(service, 'createJobsForDefinition')
        .mockResolvedValue([]);
      await service.registerDefinition(definition);
      const updated = { ...definition, schedule: '*/30 * * * *' };
      await service.registerDefinition(updated);
      await jest.advanceTimersByTimeAsync(1000);
      expect(create).not.toHaveBeenCalled();
      await jest.advanceTimersByTimeAsync(15 * 60 * 1000);
      expect(create).toHaveBeenCalledTimes(1);
      expect(create).toHaveBeenCalledWith(
        updated,
        new Date('2026-11-30T10:15:00Z'),
      );
    });
    it('zaman dilimi değişince timer yeniden kurulur', async () => {
      const from = jest.spyOn(CronJob, 'from');
      await service.registerDefinition(definition);
      await service.registerDefinition({
        ...definition,
        metadata: { timezone: 'Europe/Istanbul', catchUpPeriods: 0 },
      });
      expect(from).toHaveBeenCalledTimes(2);
    });
    it('pasifleştirme, mevcut timerı durdurur', async () => {
      const create = jest
        .spyOn(service, 'createJobsForDefinition')
        .mockResolvedValue([]);
      await service.registerDefinition(definition);
      await service.registerDefinition({ ...definition, is_active: false });
      await jest.advanceTimersByTimeAsync(1000);
      expect(create).not.toHaveBeenCalled();
    });
    it.each([
      {},
      { timezone: 42 },
      { timezone: '' },
      { timezone: 'Invalid/Zone' },
    ])(
      'geçersiz zaman dilimini yerel saate düşmeden reddeder: %j',
      async (metadata) => {
        await expect(
          service.registerDefinition({ ...definition, metadata }),
        ).rejects.toThrow();
      },
    );
    it('geçersiz yeni ifadede eski zamanlama çalışmaya devam etmez', async () => {
      const create = jest
        .spyOn(service, 'createJobsForDefinition')
        .mockResolvedValue([]);
      await service.registerDefinition(definition);
      await expect(
        service.registerDefinition({ ...definition, schedule: 'invalid cron' }),
      ).rejects.toThrow();
      await jest.advanceTimersByTimeAsync(1000);
      expect(create).not.toHaveBeenCalled();
    });
    it('callback hatası sonraki zamanlamayı durdurmaz', async () => {
      const create = jest
        .spyOn(service, 'createJobsForDefinition')
        .mockRejectedValueOnce(new Error('Database unavailable'))
        .mockResolvedValue([]);
      await service.registerDefinition(definition);
      await jest.advanceTimersByTimeAsync(1000);
      expect(Logger.prototype.error).toHaveBeenCalled();
      await jest.advanceTimersByTimeAsync(15 * 60 * 1000);
      expect(create).toHaveBeenCalledTimes(2);
    });
    it('yavaş callback sürerken ikinci callback çalışmaz', async () => {
      let finish!: (ids: string[]) => void;
      const pending = new Promise<string[]>((resolve) => {
        finish = resolve;
      });
      const create = jest
        .spyOn(service, 'createJobsForDefinition')
        .mockReturnValueOnce(pending)
        .mockResolvedValue([]);
      try {
        await service.registerDefinition({
          ...definition,
          schedule: '* * * * * *',
        });
        await jest.advanceTimersByTimeAsync(3000);
        expect(create).toHaveBeenCalledTimes(1);
        finish([]);
        await jest.advanceTimersByTimeAsync(1000);
        expect(create).toHaveBeenCalledTimes(2);
      } finally {
        finish([]);
        await jest.advanceTimersByTimeAsync(0);
      }
    });
    it('kapanış sonrasında timer tetiklenmez', async () => {
      const create = jest
        .spyOn(service, 'createJobsForDefinition')
        .mockResolvedValue([]);
      await service.registerDefinition(definition);
      await service.beforeApplicationShutdown();
      await jest.advanceTimersByTimeAsync(1000);
      expect(create).not.toHaveBeenCalled();
    });
  });

  it('pasif tanım için kilit, RPC veya job çağrısı yapmaz', async () => {
    await expect(
      service.createJobsForDefinition(
        { ...definition, is_active: false },
        period,
      ),
    ).resolves.toEqual([]);
    expect(locks.acquire).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });
  it('desteklenmeyen tanımı enerji hesabı gibi çalıştırmaz', async () => {
    await expect(
      service.createJobsForDefinition(
        { ...definition, job_name: 'OTHER' },
        period,
      ),
    ).rejects.toThrow('Desteklenmeyen');
    expect(locks.acquire).not.toHaveBeenCalled();
  });
  it('başka replika kilidi aldıysa üretim yapmaz', async () => {
    locks.acquire.mockResolvedValue(null);
    await expect(
      service.createJobsForDefinition(definition, period),
    ).resolves.toEqual([]);
    expect(send).not.toHaveBeenCalled();
    expect(jobs.createForPeriod).not.toHaveBeenCalled();
    expect(locks.release).not.toHaveBeenCalled();
  });
  it('aynı dönemde yarışan üç scheduler örneğinden yalnızca biri üretim yapar', async () => {
    let ownerExists = false;
    locks.acquire.mockImplementation(async () => {
      if (ownerExists) return null;
      ownerExists = true;
      return lock;
    });
    locks.release.mockImplementation(async () => {
      ownerExists = false;
      return true;
    });
    const replicas = [
      service,
      ...Array.from(
        { length: 2 },
        () =>
          new CalculationSchedulerService(
            { send, close } as unknown as ClientProxy,
            locks as unknown as SchedulerLockService,
            jobs as unknown as CalculationJobsService,
            definitions as unknown as CronJobDefinitionService,
          ),
      ),
    ];

    const results = await Promise.all(
      replicas.map((replica) =>
        replica.createJobsForDefinition(definition, period),
      ),
    );

    expect(results).toEqual([['101'], [], []]);
    expect(locks.acquire).toHaveBeenCalledTimes(3);
    expect(jobs.createForPeriod).toHaveBeenCalledTimes(1);
    expect(jobs.createForPeriod).toHaveBeenCalledWith('1', ['12'], period);
  });

  it('kilit -> birimler -> yenileme -> job/outbox -> kilidi bırakma sırasıyla çalışır', async () => {
    await expect(
      service.createJobsForDefinition(definition, period),
    ).resolves.toEqual(['101']);
    expect(locks.acquire).toHaveBeenCalledWith('ENERGY_CALCULATION', period);
    expect(locks.renew).toHaveBeenCalledWith(lock);
    expect(jobs.createForPeriod).toHaveBeenCalledWith('1', ['12'], period);
    expect(locks.release).toHaveBeenCalledWith(lock);
    expect(send.mock.invocationCallOrder[0]).toBeGreaterThan(
      locks.acquire.mock.invocationCallOrder[0],
    );
    expect(jobs.createForPeriod.mock.invocationCallOrder[0]).toBeGreaterThan(
      locks.renew.mock.invocationCallOrder[0],
    );
    expect(locks.release.mock.invocationCallOrder[0]).toBeGreaterThan(
      jobs.createForPeriod.mock.invocationCallOrder[0],
    );
  });
  it('RPC hatasında job oluşturmaz ve kilidi bırakır', async () => {
    const error = new Error('RPC failed');
    send.mockReturnValue(throwError(() => error));
    await expect(
      service.createJobsForDefinition(definition, period),
    ).rejects.toBe(error);
    expect(jobs.createForPeriod).not.toHaveBeenCalled();
    expect(locks.release).toHaveBeenCalledWith(lock);
  });
  it('sahiplik kaybolursa job oluşturmaz', async () => {
    locks.renew.mockResolvedValue(false);
    await expect(
      service.createJobsForDefinition(definition, period),
    ).rejects.toThrow('sahipliği kaybedildi');
    expect(jobs.createForPeriod).not.toHaveBeenCalled();
    expect(locks.release).toHaveBeenCalledWith(lock);
  });
  it('job hatasında kilidi bırakır; bırakma hatası asıl hatayı gizlemez', async () => {
    const error = new Error('Job transaction failed');
    jobs.createForPeriod.mockRejectedValue(error);
    locks.release.mockRejectedValue(new Error('Release failed'));
    await expect(
      service.createJobsForDefinition(definition, period),
    ).rejects.toBe(error);
  });
  it('kilit bırakma hatası başarılı job kaydını başarısız diye göstermez', async () => {
    locks.release.mockRejectedValue(new Error('Release failed'));
    await expect(
      service.createJobsForDefinition(definition, period),
    ).resolves.toEqual(['101']);
  });
  it('Redis erişim hatasında üretime devam etmez', async () => {
    const error = new Error('Redis failed');
    locks.acquire.mockRejectedValue(error);
    await expect(
      service.createJobsForDefinition(definition, period),
    ).rejects.toBe(error);
    expect(send).not.toHaveBeenCalled();
  });
  it('duplicate dönemin boş yeni-job sonucunu korur', async () => {
    jobs.createForPeriod.mockResolvedValue([]);
    await expect(
      service.createJobsForDefinition(definition, period),
    ).resolves.toEqual([]);
    expect(locks.release).toHaveBeenCalledWith(lock);
  });

  it('230 aktif birimi üç sayfada okur; ilk 100 kayıtla sınırlı kalmaz', async () => {
    const data = Array.from({ length: 230 }, (_, index) => ({
      id: String(index + 1),
    }));
    send.mockImplementation((_pattern, query) =>
      of({
        data: data.slice(
          (Number(query.page) - 1) * 100,
          Number(query.page) * 100,
        ),
        total: 230,
      }),
    );
    await expect(service.getActiveUnitIds()).resolves.toEqual(
      data.map((unit) => unit.id),
    );
    expect(send).toHaveBeenCalledTimes(3);
    for (let page = 1; page <= 3; page++) {
      expect(send).toHaveBeenNthCalledWith(page, 'unit.findAll', {
        page: String(page),
        limit: '100',
        is_active: 'true',
        sortBy: 'id',
        sortOrder: 'ASC',
      });
    }
  });
  it('aktif birim yoksa tek istekle boş liste döner', async () => {
    send.mockReturnValue(of({ data: [], total: 0 }));
    await expect(service.getActiveUnitIds()).resolves.toEqual([]);
    expect(send).toHaveBeenCalledTimes(1);
  });
  it('tekrarlanan birim IDlerini tekilleştirir', async () => {
    send.mockReturnValue(of({ data: [{ id: '1' }, { id: '1' }], total: 2 }));
    await expect(service.getActiveUnitIds()).resolves.toEqual(['1']);
  });
  it.each([
    null,
    {},
    { data: null, total: 0 },
    { data: [], total: -1 },
    { data: [], total: 1.5 },
  ])('geçersiz cevabı boş liste diye kabul etmez: %j', async (result) => {
    send.mockReturnValue(of(result));
    await expect(service.getActiveUnitIds()).rejects.toThrow('geçersiz liste');
  });
  it('eksik sayfada kısmi listeyi başarılı sonuç olarak döndürmez', async () => {
    send
      .mockReturnValueOnce(of({ data: [{ id: '1' }], total: 2 }))
      .mockReturnValueOnce(of({ data: [], total: 2 }));
    await expect(service.getActiveUnitIds()).rejects.toThrow('eksik');
    expect(send).toHaveBeenCalledTimes(2);
  });
  it('ikinci sayfa RPC hatasını çağırana taşır', async () => {
    const error = new Error('Unit Service unavailable');
    send
      .mockReturnValueOnce(of({ data: [{ id: '1' }], total: 2 }))
      .mockReturnValueOnce(throwError(() => error));
    await expect(service.getActiveUnitIds()).rejects.toBe(error);
  });
  it('cevap gelmezse 5 saniyede timeout olur', async () => {
    jest.useFakeTimers();
    send.mockReturnValue(NEVER);
    const assertion = expect(service.getActiveUnitIds()).rejects.toMatchObject({
      name: 'TimeoutError',
    });
    await jest.advanceTimersByTimeAsync(5000);
    await assertion;
  });
  it('uygulama kapanışında client kapanır', async () => {
    await service.onApplicationShutdown();
    expect(close).toHaveBeenCalledTimes(1);
  });
});
