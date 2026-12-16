import { EventEmitter } from 'node:events';
import { Test } from '@nestjs/testing';
import type { Namespace, Socket } from 'socket.io';
import { JwtTokenService } from '../../auth/jwt-token.service';
import { GatewayRedisModule } from '../config/gateway-redis.module';
import { RealtimeRedisService } from './realtime-redis.service';
import { RealtimeGateway } from './realtime.gateway';
import { RealtimeModule } from './realtime.module';

jest.mock('jose', () => ({}));

describe('RealtimeGateway', () => {
  const verifyToken = jest.fn();
  let gateway: RealtimeGateway;
  let middleware: Parameters<Namespace['use']>[0];

  beforeEach(async () => {
    verifyToken.mockReset();
    const moduleRef = await Test.createTestingModule({
      imports: [RealtimeModule],
    })
      // Oda ve kimlik testleri Redis bağlantısı açmamalı.
      .overrideModule(GatewayRedisModule)
      .useModule(class TestRedisModule {})
      .overrideProvider(RealtimeRedisService)
      .useValue({ publish: jest.fn() })
      .overrideProvider(JwtTokenService)
      .useValue({ verifyToken })
      .compile();
    gateway = moduleRef.get(RealtimeGateway);
    gateway.afterInit({
      use: (fn: typeof middleware) => {
        middleware = fn;
      },
    } as unknown as Namespace);
    jest.useFakeTimers({ now: 1_800_000_000_000 });
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  function socket(token?: string) {
    return Object.assign(new EventEmitter(), {
      handshake: { auth: { token } },
      data: {} as Socket['data'],
      connected: true,
      join: jest.fn(),
      disconnect: jest.fn(),
    });
  }

  function handshake(client: ReturnType<typeof socket>) {
    return new Promise<Error | undefined>((resolve) => {
      middleware(client as unknown as Socket, resolve);
    });
  }

  it.each([undefined, 'bad'])(
    'rejects token %p without leaking details',
    async (token) => {
      verifyToken.mockRejectedValue(new Error('internal verification error'));
      const client = socket(token);
      expect(await handshake(client)).toEqual(new Error('Unauthorized'));
      expect(client.data.user).toBeUndefined();
    },
  );

  it('disconnects at expiry after successful authentication', async () => {
    verifyToken.mockResolvedValue({ sub: 'u', exp: Date.now() / 1000 + 1800 });
    const client = socket('valid');
    expect(await handshake(client)).toBeUndefined();
    expect(client.data.user).toEqual({
      userId: 'u',
      expiresAt: Date.now() + 1800000,
      roles: [],
      unitIds: [],
    });
    await gateway.handleConnection(client as unknown as Socket);
    jest.advanceTimersByTime(1799999);
    expect(client.disconnect).not.toHaveBeenCalled();
    jest.advanceTimersByTime(1);
    expect(client.disconnect).toHaveBeenCalledWith(true);
  });

  it('clears the timer on early disconnect', async () => {
    const client = socket();
    client.data.user = {
      userId: 'u',
      roles: [],
      unitIds: [],
      expiresAt: Date.now() + 60000,
    };
    await gateway.handleConnection(client as unknown as Socket);
    expect(jest.getTimerCount()).toBe(1);
    client.emit('disconnect');
    expect(jest.getTimerCount()).toBe(0);
  });

  it('splits waits beyond the Node timer limit', async () => {
    const client = socket();
    client.data.user = {
      userId: 'u',
      roles: [],
      unitIds: [],
      expiresAt: Date.now() + 2147483648,
    };
    await gateway.handleConnection(client as unknown as Socket);
    jest.advanceTimersByTime(2147483647);
    expect(client.disconnect).not.toHaveBeenCalled();
    jest.advanceTimersByTime(1);
    expect(client.disconnect).toHaveBeenCalledWith(true);
  });

  it.each([
    [
      'operator',
      ['101', '102', '101'],
      [['user:u'], [['unit:101', 'unit:102']]],
    ],
    ['guest', ['101'], [['user:u']]],
    ['viewer', [], [['user:u']]],
  ] as const)(
    'joins only permitted rooms for %s',
    async (role, ids, expected) => {
      verifyToken.mockResolvedValue({
        sub: 'u',
        exp: Date.now() / 1000 + 60,
        realm_access: { roles: [role] },
        unit_ids: ids,
      });
      const client = socket('valid');
      Object.assign(client.handshake.auth, {
        unitIds: ['999'],
        userId: 'other',
      });
      expect(await handshake(client)).toBeUndefined();
      await gateway.handleConnection(client as unknown as Socket);
      expect(client.join.mock.calls).toEqual(expected);
      expect(client.disconnect).not.toHaveBeenCalled();
    },
  );

  it('closes partially initialized connections on join failure', async () => {
    const client = socket();
    client.data.user = {
      userId: 'u',
      roles: ['viewer'],
      unitIds: ['101'],
      expiresAt: Date.now() + 60000,
    };
    client.join
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error('join failed'));
    await gateway.handleConnection(client as unknown as Socket);
    expect(client.disconnect).toHaveBeenCalledWith(true);
  });
});
