import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { withInfrastructure } from './infra.mjs';
import { setupClient } from './keycloak.mjs';
import { simulateMeasurement } from './measurement.mjs';
import { seedTestData } from './seed.mjs';
import { gateway, withServices } from './services.mjs';
import { checkCalculation } from './calculation.mjs';
import { checkAlarm } from './alarm.mjs';
import { waitForReport } from './wait-for.mjs';

const timeZone = 'Europe/Istanbul';

export async function verifyPdf(bytes, fixture, measurement) {
  assert.ok(bytes.length > 1024, 'PDF beklenenden küçük');
  assert.equal(bytes.subarray(0, 5).toString('ascii'), '%PDF-');
  assert.ok(bytes.subarray(-1024).includes('%%EOF'), 'Eksik PDF');
  const task = getDocument({ data: new Uint8Array(bytes), stopAtErrors: true });
  try {
    const pdf = await task.promise;
    assert.ok(pdf.numPages > 0);
    const lines = [];
    for (let n = 1; n <= pdf.numPages; n++) {
      const page = await pdf.getPage(n);
      const content = await page.getTextContent();
      lines.push(...content.items.map((item) => item.str));
    }
    // PDF metni satır, hücre ve yazı tipi değişimlerinde parçalanabilir.
    const compact = (value) => value.normalize('NFC').replace(/\s/g, '');
    const text = compact(lines.join(' '));
    const date = new Date(measurement.periodStart);
    const ratio =
      (100 * measurement.inductiveKvarh) / measurement.activeImportKwh;
    const percent = (n) =>
      '%' +
      Number(n).toLocaleString('tr-TR', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      });
    const month = date.toLocaleDateString('tr-TR', {
      timeZone,
      month: 'long',
      year: 'numeric',
    });
    for (const value of [
      'Aylık Reaktif Enerji Raporu',
      fixture.tr.name,
      month,
      date.toLocaleDateString('tr-TR', { timeZone }) +
        percent(ratio) +
        percent(fixture.limit.limit_value),
    ]) {
      assert.ok(
        text.includes(compact(value)),
        'PDF içinde beklenen metin yok: ' + value,
      );
    }
    console.log(
      'PDF doğrulandı',
      bytes.length,
      'bayt',
      pdf.numPages,
      'sayfa',
      month,
      percent(ratio),
    );
  } finally {
    await task.destroy();
  }
}

export async function checkReport(token, fixture, measurement) {
  const period = new Date(measurement.periodStart).toLocaleDateString('sv-SE', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
  });
  const url = gateway + '/api/report-requests';
  const headers = { Authorization: 'Bearer ' + token };
  const body = {
    unitId: fixture.tr.id,
    reportType: 'MONTHLY_REACTIVE',
    period,
  };
  const response = await fetch(url, {
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(8000),
  });
  assert.equal(response.status, 202, 'Rapor talebi HTTP ' + response.status);
  const { reportRequestId: id } = await response.json();
  assert.match(String(id), /^[1-9]\d*$/);
  const details = await waitForReport(async (signal) => {
    const res = await fetch(url + '/' + id, { headers, signal });
    assert.equal(res.status, 200, 'Rapor detayı HTTP ' + res.status);
    return res.json();
  });
  assert.equal(details.reportRequestId, id);
  assert.equal(details.unitId, body.unitId);
  assert.equal(details.reportType, body.reportType);
  assert.equal(details.metadata.period, period);
  const file = await fetch(url + '/' + id + '/file', {
    headers,
    signal: AbortSignal.timeout(30000),
  });
  assert.equal(file.status, 200);
  assert.equal(
    file.headers.get('content-type')?.split(';')[0],
    'application/pdf',
  );
  assert.equal(
    file.headers.get('content-disposition'),
    'attachment; filename="report-' + id + '.pdf"',
  );
  await verifyPdf(Buffer.from(await file.arrayBuffer()), fixture, measurement);
  return id;
}

export async function runApiFlow(secrets, afterReport) {
  return withServices(
    secrets,
    [
      'unit-service',
      'ingestion-service',
      'api-gateway',
      'alarm-service',
      'report-service',
    ],
    async () => {
      const client = await setupClient(secrets);
      const fixture = await seedTestData(await client.getToken());
      const token = await client.grantUnits([fixture.tr.id]);
      const measurement = await simulateMeasurement(secrets, token, fixture);
      await checkCalculation(
        secrets,
        token,
        fixture,
        measurement,
        async (exceedance, db) => {
          const alarm = await checkAlarm(
            secrets,
            token,
            fixture,
            exceedance,
            db,
          );
          const reportId = await checkReport(
            await client.getToken(),
            fixture,
            measurement,
          );
          if (afterReport)
            await afterReport({ fixture, measurement, alarm, reportId });
        },
      );
    },
  );
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  await withInfrastructure(({ secrets }) => runApiFlow(secrets));
}
