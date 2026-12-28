import { migrateTestDatabase } from './migrate.mjs';
import { randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

// Her koşu kendine ait ağ, volume ve geçici parolalar kullanır.
export async function withInfrastructure(run, { verifyRepeat = false } = {}) {
  const project = 'mini-pms-e2e-' + randomBytes(5).toString('hex');
  const secrets = {};
  for (const key of [
    'POSTGRES_PASSWORD',
    'KEYCLOAK_DB_PASSWORD',
    'KEYCLOAK_ADMIN_PASSWORD',
    'NEO4J_PASSWORD',
    'RABBITMQ_PASSWORD',
    'JSREPORT_PASSWORD',
    'JSREPORT_SESSION_SECRET',
  ]) {
    secrets['E2E_' + key] = randomBytes(24).toString('hex');
  }
  const compose = (...args) =>
    execFileSync(
      'docker',
      ['compose', '-p', project, '-f', 'docker-compose.e2e.yml', ...args],
      {
        cwd: fileURLToPath(new URL('../../', import.meta.url)),
        env: { ...process.env, ...secrets },
        stdio: 'inherit',
      },
    );
  compose('config', '--quiet');
  try {
    compose('up', '--wait', '--wait-timeout', '200');
    await migrateTestDatabase(secrets.E2E_POSTGRES_PASSWORD, verifyRepeat);
    // Boş broker'da consumer başlamadan önce topic'leri hazırla.
    for (const topic of [
      'mpms.measurement.raw',
      'mpms.measurement.dlq',
      'mpms.limit.exceeded',
      'mpms.alarm.event',
      'mpms.report.completed',
      'mpms.calculation.result',
    ]) {
      compose(
        'exec',
        '-T',
        'kafka',
        '/opt/kafka/bin/kafka-topics.sh',
        '--bootstrap-server',
        'kafka:29092',
        '--create',
        '--if-not-exists',
        '--partitions',
        '3',
        '--replication-factor',
        '1',
        '--topic',
        topic,
      );
    }
    await run({ compose, secrets });
  } finally {
    compose('down', '--volumes');
  }
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  await withInfrastructure(
    async ({ compose }) => {
      compose('ps');
      for (const url of [
        'http://127.0.0.1:18080/realms/mini-pms/.well-known/openid-configuration',
        'http://127.0.0.1:15488/api/ping',
      ]) {
        const response = await fetch(url, {
          signal: AbortSignal.timeout(5000),
        });
        if (!response.ok) throw new Error(url + ' HTTP ' + response.status);
        await response.body?.cancel();
        console.log(url, response.status);
      }
    },
    { verifyRepeat: true },
  );
}
