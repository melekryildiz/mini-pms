jest.mock('./calculation-jobs.service', () => ({
  CalculationJobsService: class {},
}));

import { BadRequestException, NotFoundException } from '@nestjs/common';
import { RpcException } from '@nestjs/microservices';

import { CalculationJobsRpcController } from './calculation-jobs-rpc.controller';
import type { CalculationJobsService } from './calculation-jobs.service';

describe('CalculationJobsRpcController', () => {
  const recalculateUnitMonth = jest.fn();
  const controller = new CalculationJobsRpcController({
    recalculateUnitMonth,
  } as unknown as CalculationJobsService);

  beforeEach(() => recalculateUnitMonth.mockReset());

  it('birim ve ayı servise iletir, kuyruğa alma özetini döndürür', async () => {
    const summary = { unitId: '42', month: '2026-02', queuedPeriods: 2688 };
    recalculateUnitMonth.mockResolvedValue(summary);

    await expect(
      controller.recalculateUnit({ unitId: '42', month: '2026-02' }),
    ).resolves.toBe(summary);
    expect(recalculateUnitMonth).toHaveBeenCalledWith('42', '2026-02');
  });

  it.each([
    [new BadRequestException('Geçersiz ay.'), 400],
    [new NotFoundException('Aktif birim bulunamadı.'), 404],
  ])(
    'iş servisinin hatasını RPC sınırında korur (%s)',
    async (error, status) => {
      recalculateUnitMonth.mockRejectedValue(error);

      const rpcError: unknown = await controller
        .recalculateUnit({ unitId: '42', month: '2026-02' })
        .catch((reason: unknown) => reason);

      expect(rpcError).toBeInstanceOf(RpcException);
      expect((rpcError as RpcException).getError()).toEqual({
        statusCode: status,
        message: error.message,
      });
    },
  );

  it('eksik payload ile servis doğrulamasına girer', async () => {
    recalculateUnitMonth.mockRejectedValue(new BadRequestException());

    await expect(controller.recalculateUnit()).rejects.toBeInstanceOf(
      RpcException,
    );
    expect(recalculateUnitMonth).toHaveBeenCalledWith('', '');
  });
});
