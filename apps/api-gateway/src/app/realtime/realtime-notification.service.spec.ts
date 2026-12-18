import type { RealtimeGateway } from './realtime.gateway';
import { RealtimeNotificationService } from './realtime-notification.service';

jest.mock('jose', () => ({}));

describe('RealtimeNotificationService', () => {
  const result = {
    eventId: 'c1',
    jobId: '12',
    unitId: '101',
    jobType: 'ENERGY_CALCULATION',
    periodStart: '2026-01-01T00:00:00Z',
    status: 'COMPLETED',
    attemptCount: 1,
    completedAt: '2026-01-02T00:00:00Z',
  };
  it.each(['COMPLETED', 'FAILED', 'NO_DATA'])(
    'routes %s to the calculation unit',
    (status) => {
      const emit = jest.fn();
      const to = jest.fn(() => ({ emit }));
      const service = new RealtimeNotificationService({
        server: { to },
      } as unknown as RealtimeGateway);
      const data = {
        ...result,
        status,
        completedAt: status === 'FAILED' ? null : result.completedAt,
      };
      service.dispatch(
        'ws:calculation',
        JSON.stringify({ ...data, internal: 'private' }),
      );
      expect(to).toHaveBeenCalledWith('unit:101');
      expect(emit.mock.calls).toEqual([['calculation.result', data]]);
    },
  );
  it.each([
    ['ws:calculation', JSON.stringify({ ...result, status: 'RUNNING' })],
    ['ws:calculation', JSON.stringify({ ...result, unitId: 'user:123' })],
    ['ws:instant', '{'],
    [
      'ws:instant',
      JSON.stringify({
        deviceId: '1',
        organizationUnitId: '101',
        periodStart: 'bad',
      }),
    ],
    [
      'ws:alarm',
      JSON.stringify({ alarmId: '1', unitId: 'user:melek', status: 'OPEN' }),
    ],
    [
      'ws:report',
      JSON.stringify({
        reportRequestId: '1',
        status: 'COMPLETED',
        unitId: '101',
      }),
    ],
    [
      'ws:report',
      JSON.stringify({
        reportRequestId: '1',
        status: 'UNKNOWN',
        userId: 'melek',
      }),
    ],
    [
      'unknown',
      JSON.stringify({ alarmId: '1', unitId: '101', status: 'OPEN' }),
    ],
  ])('ignores invalid input on %s (%s)', (channel, message) => {
    const to = jest.fn();
    const service = new RealtimeNotificationService({
      server: { to },
    } as unknown as RealtimeGateway);
    service.dispatch(channel, message);
    expect(to).not.toHaveBeenCalled();
  });
});
