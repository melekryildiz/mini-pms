// Proje kökünde: node --env-file=.env apps/calculation-service/scripts/verify-db.cjs
// Gerçek DB bağlantısını ve mevcut cron tablosunu kontrol eder; kayıt değiştirmez.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { createRequire } = require('node:module');
const { spawn } = require('node:child_process');
const root = path.resolve(__dirname, '../../..');
const appRequire = createRequire(path.join(root, 'apps/calculation-service/package.json'));
const rootRequire = createRequire(path.join(root, 'package.json'));
const { DataSource } = appRequire('typeorm');
const ts = rootRequire('typescript');
const file = path.join(root, 'apps/calculation-service/src/app/jobs/entities/cron-job-definition.entity.ts');
const { outputText } = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2021, experimentalDecorators: true },
});
const entityModule = { exports: {} };
new Function('require', 'module', 'exports', outputText)(appRequire, entityModule, entityModule.exports);
const { CronJobDefinitionEntity } = entityModule.exports;
const db = new DataSource({
  type: 'postgres', host: process.env.DB_HOST ?? '127.0.0.1', port: Number(process.env.DB_PORT ?? 5432),
  username: process.env.POSTGRES_USER, password: process.env.POSTGRES_PASSWORD, database: process.env.POSTGRES_DB,
  entities: [CronJobDefinitionEntity], synchronize: false, migrationsRun: false,
});
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
let child;
let output = '';
(async () => {
  await db.initialize();
  await db.getRepository(CronJobDefinitionEntity).find({ take: 1 });
  console.log('PASS entity repository reads existing mini_pms.cron_job_definition');
  await db.destroy();
  const server = http.createServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  await new Promise(resolve => server.close(resolve));
  child = spawn(process.execPath, ['apps/calculation-service/dist/main.js'], {
    cwd: root, env: { ...process.env, CALCULATION_SERVICE_PORT: String(port) },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  for (const stream of [child.stdout, child.stderr]) stream.on('data', data => output = (output + data).slice(-10000));
  for (let attempt = 0; attempt < 60; attempt++) {
    if (child.exitCode !== null) throw new Error(`Calculation-service exited: ${output}`);
    try {
      const response = await fetch(`http://127.0.0.1:${port}/api`, { signal: AbortSignal.timeout(1000) });
      if (response.ok) {
        assert(output.includes('TypeOrmCoreModule dependencies initialized'), 'TypeORM connection did not initialize');
        console.log('PASS real Nest AppModule + JobsModule boots with PostgreSQL; GET /api = 200');
        return;
      }
    } catch { /* Uygulamanın açılmasını bekle. */ }
    await sleep(250);
  }
  throw new Error(`Application did not become ready: ${output}`);
})().catch(error => { console.error(error.message); process.exitCode = 1; }).finally(async () => {
  if (db.isInitialized) await db.destroy();
  if (child && child.exitCode === null) {
    child.kill('SIGTERM');
    for (let attempt = 0; attempt < 20 && child.exitCode === null; attempt++) await sleep(100);
    if (child.exitCode === null) child.kill('SIGKILL');
  }
  console.log('Test connection and temporary app closed; existing services kept running');
});
