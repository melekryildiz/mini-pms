// Proje kökünde: node --env-file=.env apps/calculation-service/scripts/verify-job-period.cjs
// Bütün test kayıtları tek transaction içinde oluşturulur ve rollback edilir.
const assert = require('node:assert/strict');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { createRequire } = require('node:module');
const fs = require('node:fs');
const appRequire = createRequire(path.resolve(__dirname, '../package.json'));
const { Client } = appRequire('pg');
const client = new Client({
  host: process.env.DB_HOST ?? '127.0.0.1', port: Number(process.env.DB_PORT ?? 5432),
  user: process.env.POSTGRES_USER, password: process.env.POSTGRES_PASSWORD, database: process.env.POSTGRES_DB,
});
async function rejects(query, parameters, code, constraint) {
  await client.query('SAVEPOINT rejected_input');
  try {
    await assert.rejects(client.query(query, parameters), error =>
      error.code === code && (!constraint || error.constraint === constraint),
    );
  } finally {
    await client.query('ROLLBACK TO SAVEPOINT rejected_input');
    await client.query('RELEASE SAVEPOINT rejected_input');
  }
}
(async () => {
  await client.connect();
  await client.query('BEGIN');
  const label = `job-period-test-${randomUUID()}`;
  const unit = (await client.query(`
    INSERT INTO mini_pms.organization_unit (organization_unit_type_id,code,name,created_by)
    VALUES (1,$1,$1,$1) RETURNING id
  `, [label])).rows[0];
  const insert = `INSERT INTO mini_pms.calculation_job (organization_unit_id,job_type,period_start)
    VALUES ($1,$2,$3) RETURNING id,status,period_start`;
  const parameters = [unit.id, 'ENERGY_CALCULATION', '2026-01-01T00:00:00.000Z'];
  const first = (await client.query(insert, parameters)).rows[0];
  assert.equal(first.status, 'PENDING');
  assert.equal(first.period_start.toISOString(), parameters[2]);
  await rejects(insert, parameters, '23505', 'uq_calculation_job_unit_type_period');
  console.log('PASS same unit/type/period cannot be inserted twice, including jobs with null cron ID');

  await client.query(insert, [unit.id, 'ENERGY_CALCULATION', '2026-01-01T00:15:00.000Z']);
  await client.query(insert, [unit.id, 'OTHER_TEST_TYPE', parameters[2]]);
  console.log('PASS different periods and job types remain independent');

  for (const period of ['2026-01-01T00:01:00Z', '2026-01-01T00:00:00.001Z', 'infinity', '-infinity']) {
    await rejects(insert, [unit.id, 'ENERGY_CALCULATION', period], '23514', 'chk_calculation_job_period');
  }
  await rejects(insert, [unit.id, 'ENERGY_CALCULATION', null], '23502');
  console.log('PASS period is required, finite and aligned to 15-minute boundaries');

  const index = await client.query(`SELECT indexname FROM pg_indexes
    WHERE schemaname='mini_pms' AND tablename='calculation_job'
    AND indexname='idx_calculation_job_status_period'`);
  assert.equal(index.rowCount, 1);
  console.log('PASS status/period index exists');

  // Yalnız şemayı değil, kullanıcının yazdığı servisin gerçek SQL'ini de çalıştır.
  const root = path.resolve(__dirname, '../../..');
  const ts = createRequire(path.join(root, 'package.json'))('typescript');
  const source = fs.readFileSync(path.join(root, 'apps/calculation-service/src/app/jobs/calculation-jobs.service.ts'), 'utf8');
  const { outputText } = ts.transpileModule(source, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2021, experimentalDecorators: true,
  } });
  const loaded = { exports: {} };
  new Function('require', 'module', 'exports', outputText)(name => {
    if (name === '@nestjs/typeorm') return { InjectRepository: () => () => undefined };
    if (name === './entities/calculation-job.entity.js') return { CalculationJobEntity: class {} };
    return appRequire(name);
  }, loaded, loaded.exports);
  const cron = (await client.query(`INSERT INTO mini_pms.cron_job_definition (job_name,schedule)
    VALUES ($1,'*/15 * * * *') RETURNING id`, [label])).rows[0];
  const service = new loaded.exports.CalculationJobsService({ manager: { transaction: async (_isolation, callback) => {
    await client.query('SAVEPOINT job_service');
    try {
      const result = await callback({ query: async (sql, args) => (await client.query(sql, args)).rows });
      await client.query('RELEASE SAVEPOINT job_service');
      return result;
    } catch (error) {
      await client.query('ROLLBACK TO SAVEPOINT job_service');
      await client.query('RELEASE SAVEPOINT job_service');
      throw error;
    }
  } } });
  const servicePeriod = new Date('2026-01-02T00:00:00.000Z');
  const ids = await service.createForPeriod(cron.id, [unit.id, unit.id], servicePeriod);
  assert.equal(ids.length, 1);
  assert.deepEqual(await service.createForPeriod(cron.id, [unit.id], servicePeriod), []);
  const next = await service.createForPeriod(cron.id, [unit.id], new Date('2026-01-02T00:15:00.000Z'));
  assert.equal(next.length, 1);
  console.log('PASS actual CalculationJobsService: insert, duplicate suppression and next period');
})().catch(error => { console.error(error); process.exitCode = 1; }).finally(async () => {
  try { await client.query('ROLLBACK'); } finally { await client.end(); }
  console.log('Test transaction rolled back; no test rows retained');
});
