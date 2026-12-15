import type { DataSource } from 'typeorm';
import { AlarmsService } from './alarms.service';
import type { LimitExceededEvent } from './alarm.types';

const event: LimitExceededEvent = {
  eventId: 'd664bd02-aa86-43e2-a9bb-5745a72c306e',
  unitId: '15',
  exceedanceId: '42',
  limitType: 'IMPORT',
  periodStart: '2026-12-15T09:00:00Z',
  periodType: 'INTERVAL',
  actualValue: '125',
  limitValue: '100',
};
const alarm = {
  id: '1',
  organization_unit_id: '15',
  status: 'OPEN',
  occurrence_count: 1,
};

describe('AlarmsService', () => {
  const query = jest.fn();
  const service = new AlarmsService({
    transaction: (work: (tx: unknown) => unknown) => work({ query }),
  } as unknown as DataSource);
  beforeEach(() => {
    query.mockReset();
  });

  it('tekrar teslimde ikinci UPSERT veya outbox kaydı yapmaz', async () => {
    query
      .mockResolvedValueOnce([{ event_id: event.eventId }])
      .mockResolvedValueOnce([alarm])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([]);
    await service.consumeLimitExceeded(event);
    await service.consumeLimitExceeded(event);
    expect(query).toHaveBeenCalledTimes(4);
    expect(query.mock.calls[2][1]).toEqual([
      'mpms.alarm.event',
      '15',
      expect.any(String),
    ]);
    expect(query.mock.calls[3]).toEqual([
      expect.stringContaining('alarm_processed_event'),
      [event.eventId],
    ]);
  });

  it('yeni aşım mevcut alarmı güncellediğinde açılış olayı üretmez', async () => {
    query
      .mockResolvedValueOnce([{ event_id: event.eventId }])
      .mockResolvedValueOnce([{ ...alarm, occurrence_count: 2 }]);
    await service.consumeLimitExceeded(event);
    expect(query).toHaveBeenCalledTimes(2);
  });

  it('outbox hatasını transaction dışına iletir', async () => {
    query
      .mockResolvedValueOnce([alarm])
      .mockResolvedValueOnce([{ ...alarm, status: 'ACKNOWLEDGED' }])
      .mockRejectedValueOnce(new Error('outbox'));
    await expect(service.acknowledge('1', 'melek')).rejects.toThrow('outbox');
  });

  it.each(['ACKNOWLEDGED', 'CLOSED'])(
    'eşzamanlı ACK isteğinde güncel %s kaydını tekrar değerlendirir',
    async (status) => {
      const current = { ...alarm, status, acknowledged_by: 'first' };
      query
        .mockResolvedValueOnce([alarm])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([current]);
      const result = await service.acknowledge('1', 'second');
      expect(result).toEqual(
        status === 'CLOSED'
          ? { kind: 'INVALID_TRANSITION' }
          : { kind: 'SUCCESS', alarm: current },
      );
      expect(query).toHaveBeenCalledTimes(3);
    },
  );
});
