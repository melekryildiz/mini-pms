// Proje kökünde: node --env-file=.env apps/calculation-service/scripts/verify-lock.cjs
// Üç bağımsız Redis bağlantısıyla gerçek SET/Lua/TTL davranışını test eder.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');
const { randomUUID } = require('node:crypto');
const root = path.resolve(__dirname, '../../..');
const appRequire = createRequire(path.join(root, 'apps/calculation-service/package.json'));
const redisRequire = createRequire(path.join(root, 'libs/modules/redis/package.json'));
const rootRequire = createRequire(path.join(root, 'package.json'));
const Redis = redisRequire('ioredis');
const ts = rootRequire('typescript');
const file = path.join(root, 'apps/calculation-service/src/app/scheduler/scheduler-lock.service.ts');
const { outputText } = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2021, experimentalDecorators: true },
});
const sourceModule = { exports: {} };
new Function('require', 'module', 'exports', outputText)(
  name => name === '@mini-pms/redis' ? { RedisService: class {} } : appRequire(name),
  sourceModule, sourceModule.exports,
);
const { SchedulerLockService } = sourceModule.exports;
const clients = Array.from({ length: 3 }, () => new Redis({
  host: process.env.REDIS_HOST ?? '127.0.0.1', port: Number(process.env.REDIS_PORT ?? 6379),
  password: process.env.REDIS_PASSWORD || undefined, lazyConnect: true,
  retryStrategy: () => null,
}));
const services = clients.map(client => new SchedulerLockService({ getClient: () => client }));
const job = `lock-test-${randomUUID()}`;
const period = new Date('2026-11-24T10:00:00.000Z');
const keys = new Set();
async function acquire(index, name = job, date = period) {
  const lock = await services[index].acquire(name, date);
  if (lock) keys.add(lock.key);
  return lock;
}
(async () => {
  await Promise.all(clients.map(client => client.connect()));
  const attempts = await Promise.all(services.map((_, index) => acquire(index)));
  assert.equal(attempts.filter(Boolean).length, 1);
  const owner = attempts.find(Boolean);
  const ownerIndex = attempts.findIndex(Boolean);
  const ttl = await clients[0].pttl(owner.key);
  assert(ttl > 50_000 && ttl <= 60_000);
  console.log('PASS 3 independent clients: exactly one lock owner, 60-second TTL');

  const impostor = { ...owner, token: randomUUID() };
  assert.equal(await services[1].release(impostor), false);
  assert.equal(await services[1].renew(impostor), false);
  assert.equal(await clients[0].get(owner.key), owner.token);
  console.log('PASS another owner cannot delete or renew the lock');

  // Yalnız test anahtarının TTL'sini kısalt; üretim sabiti değişmez.
  await clients[0].pexpire(owner.key, 5000);
  assert.equal(await services[ownerIndex].renew(owner), true);
  assert(await clients[0].pttl(owner.key) > 50_000);
  assert.equal(await services[ownerIndex].release(owner), true);
  assert.equal(await services[ownerIndex].release(owner), false);
  console.log('PASS owner renewal restores TTL; owner release succeeds once');

  const old = await acquire(0);
  await clients[0].pexpire(old.key, 1);
  for (let i = 0; i < 50 && await clients[0].exists(old.key); i++) {
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  assert.equal(await clients[0].exists(old.key), 0);
  const replacement = await acquire(1);
  assert(replacement);
  assert.notEqual(old.token, replacement.token);
  assert.equal(await services[0].release(old), false);
  assert.equal(await services[0].renew(old), false);
  assert.equal(await clients[0].get(replacement.key), replacement.token);
  console.log('PASS expired owner cannot affect a replacement lock');

  assert(await acquire(2, `${job}-other`));
  assert(await acquire(2, job, new Date('2026-11-24T10:15:00.000Z')));
  console.log('PASS different job names and periods have independent locks');
})().catch(error => { console.error(error); process.exitCode = 1; }).finally(async () => {
  try {
    if (clients[0].status === 'ready' && keys.size) await clients[0].del(...keys);
  } finally {
    await Promise.all(clients.map(async client => {
      if (client.status === 'ready') await client.quit(); else client.disconnect();
    }));
  }
  console.log('Only test-owned keys removed; Redis connections closed');
});
