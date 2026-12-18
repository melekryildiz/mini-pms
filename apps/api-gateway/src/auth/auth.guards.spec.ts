import type { ExecutionContext } from '@nestjs/common';
import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { IS_PUBLIC_KEY } from './decorators/public.decorator';
import { AuthModule } from './auth.module';
import { JwtAuthGuard } from './jwt-auth.guard';
import { JwtTokenService } from './jwt-token.service';
import { RolesGuard } from './roles.guard';

// Jest'in CommonJS ortamında JOSE yüklenmeden modül bağlantılarını test et.
jest.mock('jose', () => ({
  createRemoteJWKSet: jest.fn(),
  jwtVerify: jest.fn(),
}));

function executionContext(request: object): ExecutionContext {
  return {
    getHandler: () =>
      function handler() {
        return undefined;
      },
    getClass: () => class TestController {},
    switchToHttp: () => ({
      getRequest: () => request,
      getResponse: jest.fn(),
      getNext: jest.fn(),
    }),
  } as unknown as ExecutionContext;
}

describe('API Gateway authentication and authorization guards', () => {
  describe('JwtAuthGuard', () => {
    const verifyToken = jest.fn();
    let guard: JwtAuthGuard;

    beforeEach(async () => {
      verifyToken.mockReset();
      // Guard, AuthModule tarafından dışa açılan servisi kullanabilmeli.
      const moduleRef = await Test.createTestingModule({
        imports: [AuthModule],
        providers: [JwtAuthGuard],
      })
        .overrideProvider(JwtTokenService)
        .useValue({ verifyToken })
        .compile();

      guard = moduleRef.get(JwtAuthGuard);
    });

    it('allows public endpoints without verifying a token', async () => {
      const context = executionContext({});
      const handler = context.getHandler();
      Reflect.defineMetadata(IS_PUBLIC_KEY, true, handler);
      context.getHandler = () => handler;

      await expect(guard.canActivate(context)).resolves.toBe(true);
      expect(verifyToken).not.toHaveBeenCalled();
    });

    it.each([undefined, 'Basic abc', 'Bearer   '])(
      'rejects an unusable authorization header (%s) before verification',
      async (authorization) => {
        const context = executionContext({ headers: { authorization } });
        await expect(guard.canActivate(context)).rejects.toBeInstanceOf(
          UnauthorizedException,
        );
        expect(verifyToken).not.toHaveBeenCalled();
      },
    );

    it('passes the bare token to the service and attaches the verified user', async () => {
      const user = { sub: 'user-123' };
      verifyToken.mockResolvedValue(user);
      const request = { headers: { authorization: 'Bearer abc' } };

      await expect(guard.canActivate(executionContext(request))).resolves.toBe(
        true,
      );
      expect(verifyToken).toHaveBeenCalledWith('abc');
      expect(request).toHaveProperty('user', user);
    });

    it('returns 401 when verification fails', async () => {
      verifyToken.mockRejectedValue(new Error('expired'));
      const request = { headers: { authorization: 'Bearer expired' } };

      await expect(
        guard.canActivate(executionContext(request)),
      ).rejects.toBeInstanceOf(UnauthorizedException);
      expect(request).not.toHaveProperty('user');
    });
  });

  it('returns the 403 exception when viewer calls an admin endpoint', () => {
    const reflector = {
      getAllAndOverride: jest.fn().mockReturnValue(['admin']),
    } as unknown as Reflector;
    const guard = new RolesGuard(reflector);
    const context = executionContext({
      user: { realm_access: { roles: ['viewer'] } },
    });

    expect(() => guard.canActivate(context)).toThrow(ForbiddenException);
  });

  it('allows an operator through an operator endpoint', () => {
    const reflector = {
      getAllAndOverride: jest.fn().mockReturnValue(['admin', 'operator']),
    } as unknown as Reflector;
    const guard = new RolesGuard(reflector);
    const context = executionContext({
      user: { realm_access: { roles: ['operator'] } },
    });

    expect(guard.canActivate(context)).toBe(true);
  });
});
