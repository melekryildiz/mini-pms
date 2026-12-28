import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { withInfrastructure } from './infra.mjs';
import { setupClient } from './keycloak.mjs';
import { simulateMeasurement } from './measurement.mjs';
import { testDatabase } from './migrate.mjs';
import { seedTestData } from './seed.mjs';
import { gateway, withServices } from './services.mjs';
import { waitFor } from './wait-for.mjs';

export async function checkCalculation(
  secrets,
  token,
  { tr, limit },
  measurement,
  afterCalculation,
) {
  const db = testDatabase(secrets.E2E_POSTGRES_PASSWORD);
  await db.initialize();
  try {
    // Yalnızca zamanlama tanımını hazırla. İş, sonuç ve aşımı gerçek servis üretir.
    // Servis açılırken 15 dakikalık sınır geçilirse önceki dönemi de yakala.
    await db.query(`INSERT INTO mini_pms.cron_job_definition (job_name,schedule,metadata)
 VALUES ('ENERGY_CALCULATION','*/15 * * * *','{"timezone":"Europe/Istanbul","catchUpPeriods":2}')`);
    return await withServices(secrets, ['calculation-service'], async () => {
      const period = measurement.periodStart;
      const job = await waitFor(
        async () => {
          const [row] = await db.query(
            `SELECT id,status FROM mini_pms.calculation_job
 WHERE organization_unit_id=$1 AND period_start=$2 AND job_type='ENERGY_CALCULATION'`,
            [tr.id, period],
          );
          if (!row || ['PENDING', 'IN_PROGRESS'].includes(row.status))
            return false;
          assert.equal(
            row.status,
            'COMPLETED',
            'Hesaplama işi #' + row.id + ' ' + row.status,
          );
          return row;
        },
        { label: 'Hesaplama işi' },
      );
      const from = new Date(period);
      const to = new Date(from);
      to.setUTCDate(to.getUTCDate() + 1);
      const query = new URLSearchParams({
        from: from.toISOString().slice(0, 10),
        to: to.toISOString().slice(0, 10),
        periodType: 'INTERVAL',
      });
      const res = await fetch(
        gateway +
          '/api/calculations/units/' +
          tr.id +
          '/reactive-report?' +
          query,
        {
          headers: { Authorization: 'Bearer ' + token },
          signal: AbortSignal.timeout(8000),
        },
      );
      assert.equal(res.status, 200, 'Reaktif rapor HTTP ' + res.status);
      const report = await res.json();
      const points = report.points.filter(
        (p) => Date.parse(p.periodStart) === Date.parse(period),
      );
      assert.equal(points.length, 1);
      const expected =
        (100 * measurement.inductiveKvarh) / measurement.activeImportKwh;
      const actual = Number(points[0].inductiveRatio);
      assert.ok(
        Math.abs(actual - expected) < 0.01,
        'Endüktif oran ölçümle uyuşmuyor',
      );
      assert.equal(Number(points[0].inductiveLimit), Number(limit.limit_value));
      assert.ok(actual > Number(limit.limit_value));
      const rows = await db.query(
        `SELECT e.id,e.actual_value,e.limit_value FROM mini_pms.limit_exceedance e
 JOIN mini_pms.reactive_result r ON r.id=e.reactive_result_id
 WHERE r.calculation_job_id=$1 AND e.organization_unit_id=$2 AND e.period_start=$3
 AND e.reactive_limit_config_id=$4 AND e.period_type='INTERVAL' AND e.limit_type='INDUCTIVE'`,
        [job.id, tr.id, period, limit.id],
      );
      assert.equal(rows.length, 1, 'Tek bir endüktif dönem aşımı bekleniyor');
      assert.equal(Number(rows[0].limit_value), Number(limit.limit_value));
      assert.ok(Math.abs(Number(rows[0].actual_value) - actual) < 0.01);
      console.log('Hesap ve aşım doğrulandı', {
        job: job.id,
        status: job.status,
        actual,
        limit: rows[0].limit_value,
        exceedance: rows[0].id,
      });
      // Kafka outbox yayınlanana kadar Calculation Service açık kalmalı.
      if (afterCalculation) await afterCalculation(rows[0], db);
      return rows[0];
    });
  } finally {
    await db.destroy();
  }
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
        const measurement = await simulateMeasurement(secrets, token, fixture);
        await checkCalculation(secrets, token, fixture, measurement);
      },
    ),
  );
}
