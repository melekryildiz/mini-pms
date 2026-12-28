import { chromium } from '@playwright/test';
import lighthouse from 'lighthouse';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export async function auditScreens(origin, cookies, unitId) {
  const profile = await mkdtemp(join(tmpdir(), 'mpms-a11y-'));
  const directory = 'coverage/lighthouse';
  const results = [];
  let context;
  try {
    await mkdir(directory, { recursive: true });
    // Lighthouse varsayılan tarayıcı profilini kullanır. Kişisel profili açma.
    context = await chromium.launchPersistentContext(profile, {
      args: ['--remote-debugging-port=0'],
    });
    const port = Number(
      (await readFile(join(profile, 'DevToolsActivePort'), 'utf8')).split(
        '\n',
      )[0],
    );
    for (const path of [
      '/login',
      '/dashboard',
      '/alarms',
      '/reports',
      '/instant-values',
      '/units',
      '/units/' + unitId,
      '/devices',
      '/reactive-limits',
      '/topology',
    ]) {
      if (path === '/dashboard') await context.addCookies(cookies);
      const url = origin + path;
      const { lhr, report } = await lighthouse(url, {
        port,
        output: 'html',
        onlyCategories: ['accessibility'],
        disableStorageReset: true,
        logLevel: 'error',
      });
      if (
        lhr.runtimeError ||
        lhr.finalDisplayedUrl !== url ||
        lhr.audits['http-status-code']?.score === 0
      )
        throw new Error(
          'Ekran doğrulanamadı ' + path + ' ' + (lhr.runtimeError?.code ?? ''),
        );
      const score = lhr.categories.accessibility.score;
      if (score === null) throw new Error('Puan hesaplanamadı ' + path);
      const failed = Object.values(lhr.audits)
        .filter((a) => a.score === 0)
        .map((a) => a.id);
      const result = { path, score: Math.round(score * 100), failed };
      console.log('Lighthouse', path, result.score, failed.join(','));
      results.push(result);
      await writeFile(
        join(directory, path.slice(1).replaceAll('/', '-') + '.html'),
        report,
      );
    }
    await writeFile(
      join(directory, 'summary.json'),
      JSON.stringify(results, null, 2) + '\n',
    );
    if (results.some((row) => row.score < 90))
      throw new Error('NFR-11 erişilebilirlik eşiği karşılanmadı');
  } finally {
    await context?.close();
    await rm(profile, { recursive: true, force: true });
  }
}
