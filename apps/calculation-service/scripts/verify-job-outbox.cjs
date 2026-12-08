// node --env-file=.env apps/calculation-service/scripts/verify-job-outbox.cjs
// Gerçek TypeORM transaction'ı ve gerçek servis kodu kullanılır. Test verisi rollback edilir.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { createRequire } = require('node:module');
const root = path.resolve(__dirname, '../../..');
const req = createRequire(path.join(root, 'apps/calculation-service/package.json'));
const ts = createRequire(path.join(root, 'package.json'))('typescript');
const { DataSource } = req('typeorm');
const cache = new Map();
function load(file) {
  if (cache.has(file)) return cache.get(file).exports;
  const loaded = { exports: {} };
  cache.set(file, loaded);
  const { outputText } = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2021, experimentalDecorators: true },
  });
  new Function('require', 'module', 'exports', outputText)(name => {
    if (name === '@nestjs/typeorm') return { InjectRepository: () => () => undefined };
    if (name.startsWith('.')) return load(path.resolve(path.dirname(file), name.replace(/\.js$/, '.ts')));
    return req(name);
  }, loaded, loaded.exports);
  return loaded.exports;
}
const { CalculationJobsService } = load(path.join(root, 'apps/calculation-service/src/app/jobs/calculation-jobs.service.ts'));
const { CalculationJobEntity } = load(path.join(root, 'apps/calculation-service/src/app/jobs/entities/calculation-job.entity.ts'));
const db = new DataSource({
  type: 'postgres', host: process.env.DB_HOST ?? '127.0.0.1', port: Number(process.env.DB_PORT ?? 5432),
  username: process.env.POSTGRES_USER, password: process.env.POSTGRES_PASSWORD, database: process.env.POSTGRES_DB,
  entities: [CalculationJobEntity], synchronize: false, migrationsRun: false,
});
let runner;
(async () => {
  await db.initialize();
  runner = db.createQueryRunner();
  await runner.connect();
  await runner.startTransaction();
  const label = `job-outbox-test-${randomUUID()}`;
  const unit = (await runner.query(`INSERT INTO mini_pms.organization_unit
    (organization_unit_type_id,code,name,created_by) VALUES (1,$1,$1,$1) RETURNING id`, [label]))[0];
  const cron = (await runner.query(`INSERT INTO mini_pms.cron_job_definition
    (job_name,schedule) VALUES ($1,'*/15 * * * *') RETURNING id`, [label]))[0];
  const service = new CalculationJobsService(runner.manager.getRepository(CalculationJobEntity));
  const period = new Date('2026-01-01T00:00:00Z');
  const ids = await service.createForPeriod(cron.id, [unit.id, unit.id], period);
  assert.equal(ids.length, 1);
  const messages = await runner.query('SELECT * FROM mini_pms.event_outbox WHERE message_key=$1', [ids[0]]);
  assert.equal(messages.length, 1);
  assert.equal(messages[0].destination, 'mpms.calculation.jobs');
  assert.deepEqual(messages[0].payload, { jobId: ids[0] });
  assert.equal(messages[0].published_at, null);
  assert.deepEqual(await service.createForPeriod(cron.id, [unit.id], period), []);
  assert.equal((await runner.query('SELECT id FROM mini_pms.event_outbox WHERE message_key=$1', [ids[0]])).length, 1);
  console.log('PASS real TypeORM: job + outbox saved together; duplicate creates neither a new job nor a new message');

  // Yalnız test QueryRunner'ında outbox parametresini bozarak gerçek CHECK hatası üret.
  // Servis veya paylaşılan DB şeması değiştirilmez.
  const originalQuery = runner.query.bind(runner);
  runner.query = (sql, parameters, ...rest) => originalQuery(sql,
    sql.includes('INSERT INTO mini_pms.event_outbox')
      ? [parameters[0], parameters[1], ''] : parameters, ...rest);
  const failedPeriod = new Date('2026-01-01T00:15:00Z');
  await assert.rejects(service.createForPeriod(cron.id, [unit.id], failedPeriod),
    error => error.driverError?.constraint === 'chk_event_outbox_destination');
  runner.query = originalQuery;
  const failedJobs = await runner.query(`SELECT id FROM mini_pms.calculation_job
    WHERE organization_unit_id=$1 AND period_start=$2`, [unit.id, failedPeriod]);
  assert.equal(failedJobs.length, 0);
  console.log('PASS actual outbox CHECK failure rolls back the job INSERT');

  const retryIds = await service.createForPeriod(cron.id, [unit.id], failedPeriod);
  assert.equal(retryIds.length, 1);
  assert.equal((await runner.query('SELECT id FROM mini_pms.event_outbox WHERE message_key=$1', [retryIds[0]])).length, 1);
  console.log('PASS retry after rollback creates exactly one job and one message');
})().catch(error => { console.error(error); process.exitCode = 1; }).finally(async () => {
  if (runner) {
    if (runner.isTransactionActive) await runner.rollbackTransaction();
    await runner.release();
  }
  if (db.isInitialized) await db.destroy();
  console.log('Test transaction rolled back; no test rows retained');
});
