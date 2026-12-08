// Proje kökünde: node --env-file=.env apps/calculation-service/scripts/verify-unit-rpc.cjs
// Çalışan Unit Service'ten salt okunur RPC ile aktif birimleri ister.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');
const root = path.resolve(__dirname, '../../..');
const appRequire = createRequire(path.join(root, 'apps/calculation-service/package.json'));
const ts = createRequire(path.join(root, 'package.json'))('typescript');
const { ClientProxyFactory, Transport } = appRequire('@nestjs/microservices');
const { Client } = appRequire('pg');
const file = path.join(root, 'apps/calculation-service/src/app/scheduler/calculation-scheduler.service.ts');
const { outputText } = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2021, experimentalDecorators: true },
});
const loaded = { exports: {} };
new Function('require', 'module', 'exports', outputText)(appRequire, loaded, loaded.exports);
const client = ClientProxyFactory.create({
  transport: Transport.RMQ,
  options: {
    urls: [process.env.RABBITMQ_URL ?? 'amqp://mpms:mpms_dev_password@localhost:5672'],
    queue: 'mpms.unit', queueOptions: { durable: true },
  },
});
const db = new Client({
  host: process.env.DB_HOST ?? '127.0.0.1', port: Number(process.env.DB_PORT ?? 5432),
  user: process.env.POSTGRES_USER, password: process.env.POSTGRES_PASSWORD, database: process.env.POSTGRES_DB,
});
const service = new loaded.exports.CalculationSchedulerService(client);
(async () => {
  await db.connect();
  const ids = await service.getActiveUnitIds();
  const expected = (await db.query(`SELECT id FROM mini_pms.organization_unit
    WHERE is_active=true AND is_deleted=false ORDER BY id`)).rows.map(row => row.id);
  assert.deepEqual([...ids].sort(), [...expected].sort());
  assert.equal(new Set(ids).size, ids.length);
  console.log(`PASS actual scheduler method -> RabbitMQ -> Unit Service: ${ids.length} active units match PostgreSQL`);
})().catch(error => { console.error(error); process.exitCode = 1; }).finally(async () => {
  await service.onApplicationShutdown();
  await db.end();
  console.log('Test connections closed; no records changed');
});
