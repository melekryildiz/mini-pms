import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { withInfrastructure } from './infra.mjs';
import { setupClient } from './keycloak.mjs';
import { testDatabase } from './migrate.mjs';
import { seedTestData } from './seed.mjs';
import { brokerEnv, gateway, withServices } from './services.mjs';
import { waitFor } from './wait-for.mjs';

export async function simulateMeasurement(
  secrets,
  token,
  { tr, meter, limit },
) {
  const period = 15 * 60 * 1000;
  const start = Math.floor(Date.now() / period) * period - period;
  const child = spawn(
    process.execPath,
    ['apps/simulator/dist/main.js', 'high-inductive'],
    {
      cwd: fileURLToPath(new URL('../../', import.meta.url)),
      env: brokerEnv(secrets),
      stdio: ['ignore', 'ignore', 'inherit'],
    },
  );
  const exited = once(child, 'exit');
  let measurement;
  try {
    measurement = await waitFor(
      async (signal) => {
        if (child.exitCode !== null || child.signalCode)
          throw new Error('Simülatör ölçümden önce kapandı');
        const res = await fetch(
          gateway + '/api/units/' + tr.id + '/instant-values',
          { headers: { Authorization: 'Bearer ' + token }, signal },
        );
        assert.equal(res.status, 200, 'Anlık ölçüm HTTP ' + res.status);
        const data = await res.json();
        const row = data.meters.find(
          (m) => m.deviceId === meter.id && m.organizationUnitId === tr.id,
        );
        return row?.measurement;
      },
      { label: 'E2E sayacının ilk ölçümü' },
    );
  } finally {
    child.kill();
    const timer = setTimeout(() => child.kill('SIGKILL'), 5000);
    try {
      await exited;
    } finally {
      clearTimeout(timer);
    }
  }
  // Koşu sırasında 15 dakikalık dönem sınırı geçilebilir.
  const timestamp = Date.parse(measurement.periodStart);
  assert.ok(
    timestamp >= start &&
      timestamp + period <= Date.now() &&
      timestamp % period === 0,
  );
  assert.equal(measurement.intervalMinutes, 15);
  assert.ok(measurement.activeImportKwh > 0);
  const ratio =
    (100 * measurement.inductiveKvarh) / measurement.activeImportKwh;
  assert.ok(ratio > Number(limit.limit_value), 'Endüktif limit aşılmadı');
  // Anlık değer Redis üzerinden gelir. Kalıcı kaydı ayrıca salt okunur sorguyla doğrula.
  const db = testDatabase(secrets.E2E_POSTGRES_PASSWORD);
  await db.initialize();
  try {
    const rows = await db.query(
      'SELECT active_import_kwh,inductive_kvarh FROM mini_pms."interval" WHERE device_id=$1 AND period_start=$2',
      [meter.id, measurement.periodStart],
    );
    assert.equal(rows.length, 1);
    assert.equal(
      Number(rows[0].active_import_kwh),
      Number(measurement.activeImportKwh),
    );
    assert.equal(
      Number(rows[0].inductive_kvarh),
      Number(measurement.inductiveKvarh),
    );
  } finally {
    await db.destroy();
  }
  console.log(
    'Ölçüm doğrulandı',
    meter.id,
    measurement.periodStart,
    ratio.toFixed(2) + '%',
  );
  return measurement;
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  await withInfrastructure(({ secrets }) =>
    withServices(
      secrets,
      ['unit-service', 'ingestion-service', 'api-gateway'],
      async () => {
        const { getToken } = await setupClient(secrets);
        const token = await getToken();
        const fixture = await seedTestData(token);
        await simulateMeasurement(secrets, token, fixture);
      },
    ),
  );
}
