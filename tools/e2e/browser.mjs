import { chromium, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { issuer } from './keycloak.mjs';
import { verifyPdf } from './report.mjs';

export async function browserFlow(
  origin,
  operator,
  { fixture, measurement, alarm, reportId },
) {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ acceptDownloads: true });
    page.setDefaultTimeout(30000);
    await page.goto(origin + '/login');
    await page.getByRole('button', { name: 'Keycloak ile giriş yap' }).click();
    await page.waitForURL(issuer + '/protocol/openid-connect/auth**');
    await page.locator('#username').fill(operator.username);
    await page.locator('#password').fill(operator.password);
    await page.locator('#kc-login').click();
    await page.waitForURL(origin + '/dashboard');
    console.log('Keycloak operatör girişi doğrulandı');
    await page.goto(origin + '/alarms');
    const row = page
      .getByRole('row')
      .filter({ hasText: fixture.tr.name })
      .filter({ hasText: 'Endüktif' });
    await expect(row.getByRole('button', { name: 'Onayla', exact: true }))
      .toBeVisible({ timeout: 15000 })
      .catch(async (error) => {
        console.error(
          'Alarm ekranı',
          (await page.locator('body').innerText()).slice(-500),
        );
        throw error;
      });
    const ack = page.waitForResponse(
      (r) =>
        r.url() === origin + '/api/gateway/alarms/' + alarm.id + '/ack' &&
        r.request().method() === 'POST',
    );
    const [result] = await Promise.all([
      ack,
      row.getByRole('button', { name: 'Onayla', exact: true }).click(),
    ]);
    expect(result.status()).toBe(200);
    await expect(row.getByText('Onaylandı', { exact: true })).toBeVisible({
      timeout: 15000,
    });
    console.log('Alarm onaylandı', alarm.id);
    await page.goto(origin + '/reports');
    await expect(
      page.getByText('Canlı bağlantı açık', { exact: true }),
    ).toBeVisible({ timeout: 20000 });
    // Servis hesabının raporu başka kullanıcıya ait. Operatör kendi raporunu ister.
    const other = await page.request.get(
      origin + '/api/gateway/report-requests/' + reportId + '/file',
    );
    expect(other.status()).toBe(403);
    const period = new Date(measurement.periodStart).toLocaleDateString(
      'sv-SE',
      { timeZone: 'Europe/Istanbul', year: 'numeric', month: '2-digit' },
    );
    await page.getByLabel('Birim').selectOption({ value: fixture.tr.id });
    await page.getByLabel('Dönem').fill(period);
    const created = page.waitForResponse(
      (r) =>
        r.url() === origin + '/api/gateway/report-requests' &&
        r.request().method() === 'POST',
    );
    const [response] = await Promise.all([
      created,
      page.getByRole('button', { name: 'Talep oluştur' }).click(),
    ]);
    expect(response.status()).toBe(202);
    const { reportRequestId: id } = await response.json();
    expect(id).not.toBe(reportId);
    const link = page.locator(
      'a[href="/api/gateway/report-requests/' + id + '/file"]',
    );
    await expect(link).toBeVisible({ timeout: 60000 });
    const pending = page.waitForEvent('download');
    const [download] = await Promise.all([pending, link.click()]);
    expect(download.suggestedFilename()).toBe('report-' + id + '.pdf');
    await verifyPdf(
      await readFile(await download.path()),
      fixture,
      measurement,
    );
    console.log('Operatörün raporu indirildi', id);
    if (process.argv.includes('--accessibility')) {
      const { auditScreens } = await import('./accessibility.mjs');
      await auditScreens(
        origin,
        await page.context().cookies(origin),
        fixture.tr.id,
      );
    }
  } finally {
    await browser.close();
  }
}
