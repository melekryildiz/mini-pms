import { Test } from '@nestjs/testing';
import { HealthModule } from './health.module.js';
import { HealthController } from './health.controller.js';
import { withTimeout } from './utils/with-timeout.js';
import { jsreport, keycloak } from './indicators/http.js';

class Db {
  query = jest.fn().mockResolvedValue([{ value: 1 }]);
}
class Redis {
  check = jest.fn().mockResolvedValue({ status: 'up' });
}
class Graph {
  check = jest.fn().mockResolvedValue({ status: 'up' });
}

async function setup() {
  const module = await Test.createTestingModule({
    imports: [
      HealthModule.register({ postgres: Db, redis: Redis, neo4j: Graph }),
    ],
    providers: [Db, Redis, Graph],
  }).compile();
  return { module, controller: module.get(HealthController) };
}
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});
it('liveness altyapıya sorgu göndermez', async () => {
  const { module, controller } = await setup();
  expect(controller.live()).toEqual({ status: 'ok' });
  expect(module.get(Db).query).not.toHaveBeenCalled();
  await module.close();
});
it('yalnız seçilen bağlantıları denetler ve SELECT 1 kullanır', async () => {
  const { module, controller } = await setup();
  expect(await controller.check()).toEqual({
    status: 'ok',
    dependencies: {
      postgres: { status: 'up' },
      redis: { status: 'up' },
      neo4j: { status: 'up' },
    },
  });
  expect(module.get(Db).query).toHaveBeenCalledWith('SELECT 1');
  await module.close();
});
it('hata ayrıntılarını gizler, çalışan bağımlılıkları da bildirir', async () => {
  const { module, controller } = await setup();
  module.get(Db).query.mockRejectedValue(new Error('secret'));
  module.get(Graph).check.mockResolvedValue({ status: 'down' });
  await expect(controller.check()).rejects.toMatchObject({
    status: 503,
    response: {
      status: 'degraded',
      dependencies: {
        postgres: { status: 'down' },
        neo4j: { status: 'down' },
        redis: { status: 'up' },
      },
    },
  });
  await module.close();
});
it('yavaş kontrolde 2 saniyede 503 döner, çakışan talepler tek sorgu kullanır', async () => {
  const { module, controller } = await setup();
  jest.useFakeTimers();
  module.get(Db).query.mockReturnValue(new Promise(() => undefined));
  const checks = [controller.check(), controller.check()].map((p) =>
    expect(p).rejects.toMatchObject({ status: 503 }),
  );
  await jest.advanceTimersByTimeAsync(2000);
  await Promise.all(checks);
  expect(module.get(Db).query).toHaveBeenCalledTimes(1);
  await module.close();
});
it('hızlı kontrolden sonra timer temizlenir', async () => {
  jest.useFakeTimers();
  expect(await withTimeout(async () => 42)).toBe(42);
  expect(jest.getTimerCount()).toBe(0);
});
it('yanlış realm bilgisini ve başarısız ping yanıtını reddeder', async () => {
  jest.replaceProperty(process, 'env', {
    ...process.env,
    KEYCLOAK_ISSUER: 'https://test/realms/mpms',
  });
  jest
    .spyOn(global, 'fetch')
    .mockResolvedValueOnce(Response.json({ issuer: 'https://test/other' }))
    .mockResolvedValueOnce(new Response(null, { status: 503 }));
  expect(await keycloak()).toBe(false);
  expect(await jsreport()).toBe(false);
});
