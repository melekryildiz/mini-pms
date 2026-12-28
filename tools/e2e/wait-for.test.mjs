import assert from 'node:assert/strict';
import test from 'node:test';
import { waitFor, waitForReport } from './wait-for.mjs';

test('aynı talebi tamamlanana kadar sorgular', async () => {
  const statuses = ['PENDING', 'PROCESSING', 'COMPLETED'];
  const report = await waitForReport(
    async () => ({ reportRequestId: '42', status: statuses.shift() }),
    { interval: 1 },
  );
  assert.equal(report.status, 'COMPLETED');
  assert.equal(statuses.length, 0);
});
test('FAILED durumundan sonra bir daha sorgulamaz', async () => {
  let calls = 0;
  await assert.rejects(
    waitForReport(
      async () => {
        calls++;
        return { reportRequestId: '42', status: 'FAILED' };
      },
      { timeout: 100, interval: 1 },
    ),
    /#42.*FAILED/,
  );
  assert.equal(calls, 1);
});
test('beklenmeyen durum ve HTTP hatası saklanmaz', async () => {
  await assert.rejects(
    waitForReport(async () => ({ status: 'UNKNOWN' })),
    /UNKNOWN/,
  );
  await assert.rejects(
    waitForReport(async () => {
      throw new Error('HTTP 403');
    }),
    /403/,
  );
});
test('yanıt vermeyen işlemde süre sınırı uygulanır ve signal iptal edilir', async () => {
  let signal;
  await assert.rejects(
    waitFor(
      (s) => {
        signal = s;
        return new Promise(() => undefined);
      },
      { timeout: 20 },
    ),
    /süre doldu/,
  );
  assert.ok(signal.aborted);
});
