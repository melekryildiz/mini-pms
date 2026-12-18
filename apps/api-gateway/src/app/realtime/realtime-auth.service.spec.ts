import { Test } from '@nestjs/testing';
import type { Socket } from 'socket.io';
import { JwtTokenService } from '../../auth/jwt-token.service';
import { RealtimeAuthService } from './realtime-auth.service';

jest.mock('jose', () => ({}));

describe('RealtimeAuthService', () => {
  const verifyToken = jest.fn();
  let service: RealtimeAuthService;

  beforeEach(async () => {
    verifyToken.mockReset();
    const moduleRef = await Test.createTestingModule({
      providers: [
        RealtimeAuthService,
        { provide: JwtTokenService, useValue: { verifyToken } },
      ],
    }).compile();
    service = moduleRef.get(RealtimeAuthService);
  });

  function authenticate(token: unknown) {
    return service.authenticate({
      handshake: { auth: { token } },
    } as unknown as Socket);
  }

  it.each([undefined, null, '  ', 123])(
    'rejects token %p before verification',
    async (token) => {
      await expect(authenticate(token)).rejects.toThrow(
        'Access token is required',
      );
      expect(verifyToken).not.toHaveBeenCalled();
    },
  );

  it('propagates verification failure', async () => {
    verifyToken.mockRejectedValue(new Error('signature failed'));
    await expect(authenticate('bad')).rejects.toThrow('signature failed');
  });

  it.each([
    [{ exp: 4102444800 }, 'Invalid token subject'],
    [{ sub: ' ' }, 'Invalid token subject'],
    [{ sub: 'u' }, 'Invalid token expiration'],
    [{ sub: 'u', exp: NaN }, 'Invalid token expiration'],
    [{ sub: 'u', exp: 1 }, 'Access token expired'],
  ] as const)('rejects invalid claims %p', async (claims, message) => {
    verifyToken.mockResolvedValue(claims);
    await expect(authenticate('abc')).rejects.toThrow(message);
  });

  it('reads Keycloak realm roles and the configured unit claim', async () => {
    verifyToken.mockResolvedValue({
      sub: 'u',
      exp: 4102444800,
      realm_access: { roles: ['operator', null] },
      unit_ids: ['101', '102'],
    });
    await expect(authenticate('abc')).resolves.toMatchObject({
      roles: ['operator'],
      unitIds: ['101', '102'],
    });
  });

  it('grants no units for a malformed list', async () => {
    verifyToken.mockResolvedValue({
      sub: 'u',
      exp: 4102444800,
      unit_ids: ['101', 'invalid'],
    });
    await expect(authenticate('abc')).resolves.toMatchObject({ unitIds: [] });
  });

  it('defaults missing roles and units to empty lists', async () => {
    verifyToken.mockResolvedValue({ sub: 'u', exp: 4102444800, extra: true });
    await expect(authenticate(' abc ')).resolves.toEqual({
      userId: 'u',
      expiresAt: 4102444800000,
      roles: [],
      unitIds: [],
    });
    expect(verifyToken).toHaveBeenCalledWith('abc');
  });
});
