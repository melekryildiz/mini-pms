import { ClientProxy } from '@nestjs/microservices';
import { of, throwError } from 'rxjs';
import { ReportRequestsController } from './report-requests.controller';
describe('Rapor erişimi', () => {
  const send = jest.fn();
  const controller = new ReportRequestsController({
    send,
  } as unknown as ClientProxy);
  const viewer = {
    user: {
      sub: 'viewer1',
      unit_ids: ['14'],
      realm_access: { roles: ['viewer'] },
    },
  };
  beforeEach(() => send.mockReset());
  it('istemcinin sahiplik ve admin iddiasını kullanmaz', async () => {
    send.mockReturnValue(of({}));
    await controller.create(viewer, { unitId: '14', requestedBy: 'other' });
    expect(send.mock.calls[0][1].requestedBy).toBe('viewer1');
    await controller.list(viewer, {});
    expect(send.mock.calls[1][1].isAdmin).toBe(false);
  });
  it('yetkisiz birime rapor oluşturmaz', () => {
    expect(() => controller.create(viewer, { unitId: '15' })).toThrow();
    expect(send).not.toHaveBeenCalled();
  });
  it('başkasının dosyasını jsreport çağrısından önce reddeder', async () => {
    send.mockReturnValue(
      of({ requestedBy: 'other', status: 'COMPLETED', fileId: 'abc' }),
    );
    await expect(controller.download(viewer, '42')).rejects.toMatchObject({
      status: 403,
    });
  });
  it('servisin erişim hatasını korur', async () => {
    send.mockReturnValue(throwError(() => ({ statusCode: 403 })));
    await expect(controller.download(viewer, '42')).rejects.toMatchObject({
      status: 403,
    });
  });
  it.each(['PENDING', 'PROCESSING', 'FAILED'])(
    '%s dosyasını indirmez',
    async (status) => {
      send.mockReturnValue(of({ requestedBy: 'viewer1', status }));
      await expect(controller.download(viewer, '42')).rejects.toMatchObject({
        status: 409,
      });
    },
  );
});
