import type { ClientProxy } from '@nestjs/microservices';
import { of, throwError, TimeoutError } from 'rxjs';
import { AlarmsController } from './alarms.controller';

describe('AlarmsController', () => {
  const send = jest.fn();
  const controller = new AlarmsController({ send } as unknown as ClientProxy);
  const req = {
    user: { preferred_username: 'melek' },
    body: { username: 'fake' },
  };
  beforeEach(() => {
    send.mockReset();
  });

  it.each([
    ['acknowledge', 'alarm.ack'],
    ['close', 'alarm.close'],
  ] as const)(
    '%s doğrulanmış kullanıcı adını iletir',
    async (method, pattern) => {
      const alarm = { id: '15' };
      send.mockReturnValue(of({ kind: 'SUCCESS', alarm }));
      await expect(controller[method]('15', req)).resolves.toEqual(alarm);
      expect(send).toHaveBeenCalledWith(pattern, {
        id: '15',
        username: 'melek',
      });
    },
  );
  it('kullanıcı adı yoksa RPC çağrısı yapmaz', async () => {
    await expect(controller.close('1', {})).rejects.toMatchObject({
      status: 401,
    });
    expect(send).not.toHaveBeenCalled();
  });
  it.each([
    [422, of({ kind: 'INVALID_TRANSITION' })],
    [404, of({ kind: 'NOT_FOUND' })],
    [400, throwError(() => ({ statusCode: 400 }))],
    [502, of({})],
    [504, throwError(() => new TimeoutError())],
  ] as const)('HTTP %i dönüştürmesi', async (status, response) => {
    send.mockReturnValue(response);
    await expect(controller.acknowledge('1', req)).rejects.toMatchObject({
      status,
    });
  });
});
