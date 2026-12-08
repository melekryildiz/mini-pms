import type { ExecutionContext, INestApplication } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { of, throwError } from 'rxjs';

import { RolesGuard } from '../../auth/roles.guard';
import { CalculationsController } from './calculations.controller';

describe('Yeniden hesaplama HTTP ucu', () => {
  let app: INestApplication;
  let url: string;
  const send = jest.fn();

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [CalculationsController],
      providers: [{ provide: 'CALCULATION_SERVICE', useValue: { send } }],
    }).compile();

    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api');
    app.useGlobalGuards(
      {
        canActivate(context: ExecutionContext): boolean {
          // JWT doğrulamasını bu testte taklit et. Roller gerçek guard'a gider.
          const request = context.switchToHttp().getRequest();
          request.user = {
            realm_access: { roles: [request.headers['x-test-role']] },
          };
          return true;
        },
      },
      new RolesGuard(app.get(Reflector)),
    );

    await app.listen(0, '127.0.0.1');
    url = await app.getUrl();
  });

  beforeEach(() => send.mockReset());
  afterAll(async () => app?.close());

  function recalculate(role: string) {
    return fetch(`${url}/api/calculations/units/42/recalculate-unit`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-test-role': role },
      body: JSON.stringify({ month: '2026-02' }),
    });
  }

  it.each(['operator', 'admin'])(
    '%s rolüne 202 ve kuyruğa alma özetini döndürür',
    async (role) => {
      const summary = { unitId: '42', month: '2026-02', queuedPeriods: 2688 };
      send.mockReturnValue(of(summary));

      const response = await recalculate(role);

      expect(response.status).toBe(202);
      expect(await response.json()).toEqual(summary);
      expect(send).toHaveBeenCalledWith('calculation.recalculateUnit', {
        unitId: '42',
        month: '2026-02',
      });
    },
  );

  it('viewer isteğini RPC göndermeden 403 ile reddeder', async () => {
    const response = await recalculate('viewer');

    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ statusCode: 403 });
    expect(send).not.toHaveBeenCalled();
  });

  it('viewer aylık raporu okuyabilir ve filtreler RPC’ye aktarılır', async () => {
    const report = {
      unitId: '42',
      periodType: 'MONTH',
      points: [
        { periodStart: '2026-02-01T00:00:00.000Z', inductiveRatio: '30.0000' },
      ],
    };
    send.mockReturnValue(of(report));

    const response = await fetch(
      `${url}/api/calculations/units/42/reactive-report?from=2026-02-01&to=2026-03-01&periodType=MONTH`,
      { headers: { 'x-test-role': 'viewer' } },
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(report);
    expect(send).toHaveBeenCalledWith('calculation.getReactiveReport', {
      unitId: '42',
      from: '2026-02-01',
      to: '2026-03-01',
      periodType: 'MONTH',
    });
  });

  it.each([400, 404])(
    'Calculation Service RPC hatasını HTTP %i olarak döndürür',
    async (statusCode) => {
      send.mockReturnValue(
        throwError(() => ({ statusCode, message: 'İş hatası.' })),
      );

      const response = await recalculate('operator');

      expect(response.status).toBe(statusCode);
      expect(await response.json()).toMatchObject({ message: 'İş hatası.' });
    },
  );
});
