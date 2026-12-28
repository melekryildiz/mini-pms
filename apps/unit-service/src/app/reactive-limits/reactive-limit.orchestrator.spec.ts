import { NotFoundException } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import { ReactiveLimitEntity } from './entities/reactive-limit.entity.js';
import { ReactiveLimitOrchestrator } from './reactive-limit.orchestrator.js';
import type { ReactiveLimitService } from './reactive-limit.service.js';

jest.mock('@nestjs/typeorm', () => ({
  InjectRepository: () => () => undefined,
}));

function setup() {
  const findOne = jest.fn();
  const manager = { getRepository: jest.fn(() => ({ findOne })) };
  // Gerçek @Transactional dekoratörü callback'i bu işlem yöneticisiyle çalıştırır.
  const connection = {
    transaction: jest.fn((run: (tx: typeof manager) => Promise<unknown>) =>
      run(manager),
    ),
  };
  const service = { create: jest.fn(), update: jest.fn() };
  const orchestrator = new ReactiveLimitOrchestrator(
    connection as unknown as EntityManager,
    service as unknown as ReactiveLimitService,
  );
  return { orchestrator, manager, findOne, service };
}

describe('ReactiveLimitOrchestrator', () => {
  it('oluşturma verisini işlem yöneticisiyle birlikte servise iletir', async () => {
    const { orchestrator, manager, service } = setup();
    const data = {
      organization_unit_id: '2',
      limit_type: 'INDUCTIVE',
      limit_value: '20',
      valid_from: new Date('2026-01-01T00:00:00Z'),
      valid_to: null,
    };
    const saved = { id: '7', ...data };
    service.create.mockResolvedValue(saved);

    await expect(orchestrator.create(data)).resolves.toBe(saved);
    expect(service.create).toHaveBeenCalledWith(data, manager);
  });

  it('güncellemeden önce yazma kilidi ister ve aynı işlemde günceller', async () => {
    const { orchestrator, manager, findOne, service } = setup();
    const existing = { id: '7', limit_value: '20' };
    const data = { limit_value: '25' };
    const saved = { ...existing, ...data };
    findOne.mockResolvedValue(existing);
    service.update.mockResolvedValue(saved);

    await expect(orchestrator.update('7', data)).resolves.toBe(saved);
    expect(manager.getRepository).toHaveBeenCalledWith(ReactiveLimitEntity);
    expect(findOne).toHaveBeenCalledWith({
      where: { id: '7' },
      lock: { mode: 'pessimistic_write' },
    });
    expect(service.update).toHaveBeenCalledWith(existing, data, manager);
  });

  it('kayıt yoksa güncelleme yapmadan hata verir', async () => {
    const { orchestrator, findOne, service } = setup();
    findOne.mockResolvedValue(null);

    await expect(
      orchestrator.update('7', { limit_value: '25' }),
    ).rejects.toThrow(NotFoundException);
    expect(service.update).not.toHaveBeenCalled();
  });
});
