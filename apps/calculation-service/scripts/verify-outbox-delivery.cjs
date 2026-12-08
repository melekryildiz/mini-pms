// node --env-file=.env apps/calculation-service/scripts/verify-outbox-delivery.cjs
// Ayrı test şeması ve ayrı RabbitMQ kuyruğu kullanır; mevcut mesajlara dokunmaz.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');
const { randomUUID } = require('node:crypto');
const root = path.resolve(__dirname, '../../..');
const req = createRequire(path.join(root, 'apps/calculation-service/package.json'));
const ts = createRequire(path.join(root, 'package.json'))('typescript');
const { DataSource } = req('typeorm');
const { ClientProxyFactory, Transport } = req('@nestjs/microservices');
const { throwError } = req('rxjs');
const { Logger } = req('@nestjs/common');
Logger.overrideLogger(false);
const file = path.join(root, 'apps/calculation-service/src/app/scheduler/calculation-outbox.service.ts');
const { outputText } = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2021, experimentalDecorators: true },
});
const loaded = { exports: {} };
new Function('require', 'module', 'exports', outputText)(name =>
  name === '@nestjs/typeorm' ? { InjectDataSource: () => () => undefined } : req(name), loaded, loaded.exports);
const { CalculationOutboxService } = loaded.exports;
const suffix = randomUUID().replaceAll('-', '');
const schema = `outbox_test_${suffix}`;
const table = `${schema}.event_outbox`;
const queue = `outbox-test-${suffix}`;
const url = process.env.RABBITMQ_URL ?? 'amqp://mpms:mpms_dev_password@localhost:5672';
const db = new DataSource({ type: 'postgres',
  host: process.env.DB_HOST ?? '127.0.0.1', port: Number(process.env.DB_PORT ?? 5432),
  username: process.env.POSTGRES_USER, password: process.env.POSTGRES_PASSWORD, database: process.env.POSTGRES_DB,
  synchronize: false, migrationsRun: false,
});
const rewrite = sql => sql.replaceAll('mini_pms.event_outbox', table);
const dataSource = {
  transaction: (isolation, callback) => db.transaction(isolation, manager =>
    callback({ query: (sql, args) => manager.query(rewrite(sql), args) })),
};
const clients = Array.from({ length: 3 }, () => ClientProxyFactory.create({
  transport: Transport.RMQ, options: {
    urls: [url], queue, persistent: true, queueOptions: { durable: false },
  },
}));
const services = clients.map(client => new CalculationOutboxService(dataSource, client));
let connection, channel, schemaCreated = false, retryService;
async function drain() {
  const result = [];
  while (true) { const message = await channel.get(queue, { noAck: true }); if (!message) return result; result.push(message); }
}
async function waitUntil(check) {
  const deadline = Date.now() + 10000;
  while (Date.now() < deadline) {
    if (await check()) return;
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  throw new Error('Timed out waiting for test condition');
}
async function seed(count) {
  await db.query(`TRUNCATE ${table}`);
  await db.query(`INSERT INTO ${table} (event_id,destination,message_key,payload)
    SELECT gen_random_uuid(),'mpms.calculation.jobs',n::text,jsonb_build_object('jobId',n::text)
    FROM generate_series(1,$1::integer) n`, [count]);
}
(async () => {
  await db.initialize();
  await db.query(`CREATE SCHEMA ${schema}`); schemaCreated = true;
  await db.query(`CREATE TABLE ${table} (LIKE mini_pms.event_outbox INCLUDING ALL)`);
  connection = await req('amqplib').connect(url);
  channel = await connection.createChannel();
  await channel.assertQueue(queue, { durable: false });
  await seed(30);
  const counts = await Promise.all(services.map(service => service.publishPending(10)));
  assert.equal(counts.reduce((sum, count) => sum + count, 0), 30);
  const rows = await db.query(`SELECT * FROM ${table}`);
  assert(rows.every(row => row.published_at !== null));
  const messages = await drain();
  assert.equal(messages.length, 30);
  const seen = new Set();
  for (const message of messages) {
    const body = JSON.parse(message.content.toString());
    assert.equal(body.pattern, 'calculation.execute');
    const row = rows.find(row => row.message_key === body.data.jobId);
    assert(row);
    assert.equal(message.properties.messageId, row.event_id);
    assert.equal(message.properties.deliveryMode, 2);
    seen.add(body.data.jobId);
  }
  assert.equal(seen.size, 30);
  console.log('PASS 3 concurrent senders: 30 distinct rows delivered once, confirmed and marked; stable IDs and persistent messages');

  await seed(1);
  let failMarking = true;
  const failingSource = {
    transaction: (isolation, callback) => db.transaction(isolation, manager => callback({
      query: (sql, args) => {
        let actual = rewrite(sql);
        if (failMarking && sql.includes('UPDATE mini_pms.event_outbox')) {
          failMarking = false;
          actual = actual.replace('SET published_at = NOW()', "SET published_at = NOW(), destination = ''");
        }
        return manager.query(actual, args);
      },
    })),
  };
  const ambiguous = new CalculationOutboxService(failingSource, clients[0]);
  await assert.rejects(ambiguous.publishPending(1), error => error.driverError?.constraint === 'chk_event_outbox_destination');
  assert.equal((await db.query(`SELECT published_at FROM ${table}`))[0].published_at, null);
  assert.equal(await services[0].publishPending(1), 1);
  const duplicates = await drain();
  assert.equal(duplicates.length, 2);
  assert.equal(duplicates[0].properties.messageId, duplicates[1].properties.messageId);
  console.log('PASS broker accepted but DB marking failed: row stays pending; retry uses identical message ID (at-least-once)');

  await seed(1);
  let attempts = 0;
  retryService = new CalculationOutboxService(dataSource, {
    emit: (...args) => {
      attempts++;
      return attempts === 1 ? throwError(() => new Error('Injected broker outage')) : clients[0].emit(...args);
    },
    close: () => undefined,
  });
  retryService.onModuleInit();
  await waitUntil(() => attempts >= 1);
  assert.equal((await db.query(`SELECT published_at FROM ${table}`))[0].published_at, null);
  await waitUntil(async () => (await db.query(`SELECT published_at FROM ${table}`))[0].published_at !== null);
  await retryService.beforeApplicationShutdown();
  assert(attempts >= 2);
  assert.equal((await drain()).length, 1);
  console.log('PASS automatic loop retries after failure and stops cleanly');
})().catch(error => { console.error(error); process.exitCode = 1; }).finally(async () => {
  if (retryService) await retryService.beforeApplicationShutdown();
  for (const service of services) await service.beforeApplicationShutdown();
  await Promise.all(clients.map(client => client.close()));
  if (channel) { await channel.deleteQueue(queue); await channel.close(); }
  if (connection) await connection.close();
  if (schemaCreated) await db.query(`DROP SCHEMA ${schema} CASCADE`);
  if (db.isInitialized) await db.destroy();
  console.log('Only isolated test schema/queue removed; connections closed');
});
