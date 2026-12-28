import { setTimeout as sleep } from 'node:timers/promises';

// Koşul geçici durumda false döner. Hatalar bekletilmeden çağırana iletilir.
export async function waitFor(
  check,
  { timeout = 60000, interval = 1000, label = 'Koşul' } = {},
) {
  const controller = new AbortController();
  const { signal } = controller;
  let timer;
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => {
      const error = new Error(label + ' için süre doldu (' + timeout + ' ms)');
      reject(error);
      controller.abort(error);
    }, timeout);
  });
  async function poll() {
    while (true) {
      signal.throwIfAborted();
      const result = await check(signal);
      if (result) return result;
      await sleep(interval, undefined, { signal });
    }
  }
  try {
    return await Promise.race([poll(), deadline]);
  } finally {
    clearTimeout(timer);
  }
}

export function waitForReport(readDetails, options) {
  return waitFor(
    async (signal) => {
      const report = await readDetails(signal);
      switch (report.status) {
        case 'PENDING':
        case 'PROCESSING':
          return false;
        case 'COMPLETED':
          return report;
        case 'FAILED':
          throw new Error(
            'Rapor #' + report.reportRequestId + ' üretilemedi (FAILED)',
          );
        default:
          throw new Error('Bilinmeyen rapor durumu: ' + report.status);
      }
    },
    { label: 'Rapor', ...options },
  );
}
