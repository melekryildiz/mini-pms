import type { ObjectLiteral, Repository } from 'typeorm';
import { DeviceService } from './devices/device.service.js';
import { ReactiveLimitService } from './reactive-limits/reactive-limit.service.js';
import { UnitService } from './units/unit.service.js';

jest.mock('@nestjs/typeorm', () => ({
  InjectRepository: () => () => undefined,
}));

describe('Sunucu taraflı sayfalama', () => {
  const findAndCount = jest.fn();
  function repository<T extends ObjectLiteral>() {
    return { findAndCount } as unknown as Repository<T>;
  }
  const units = new UnitService(repository(), repository());
  const devices = new DeviceService(repository());
  const limits = new ReactiveLimitService(repository());

  beforeEach(() => {
    findAndCount.mockReset().mockResolvedValue([[], 41]);
  });

  it.each([
    ['birim', units],
    ['cihaz', devices],
  ] as const)(
    '%s listesinde aynı tarihleri id ile sıralar ve 4. sayfada 30 kayıt atlar',
    async (_, service) => {
      await expect(
        service.getList(4, 10, 'created_at', 'DESC'),
      ).resolves.toEqual({ data: [], total: 41 });
      expect(findAndCount).toHaveBeenCalledWith({
        where: { is_deleted: false },
        skip: 30,
        take: 10,
        order: { created_at: 'DESC', id: 'DESC' },
      });
      expect(Object.keys(findAndCount.mock.calls[0][0].order)).toEqual([
        'created_at',
        'id',
      ]);
    },
  );

  it('varsayılan sıralamada yalnızca id kullanır', async () => {
    await devices.getList();
    expect(findAndCount).toHaveBeenCalledWith(
      expect.objectContaining({ order: { id: 'ASC' }, skip: 0, take: 10 }),
    );
  });

  it('limitlerde ve birim geçmişinde tarih eşitliğini id ile çözer', async () => {
    await limits.getListByUnitId('7', 2, 10);
    await units.getHistory('7', 2, 10);
    for (const [index, key] of ['valid_from', 'created_at'].entries()) {
      expect(findAndCount).toHaveBeenNthCalledWith(index + 1, {
        where: { organization_unit_id: '7' },
        skip: 10,
        take: 10,
        order: { [key]: 'DESC', id: 'DESC' },
      });
    }
  });
});
