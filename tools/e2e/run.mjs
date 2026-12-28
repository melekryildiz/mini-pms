import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { withInfrastructure } from './infra.mjs';
import { issuer, setupOperator } from './keycloak.mjs';
import { gateway } from './services.mjs';
import { runApiFlow } from './report.mjs';
import { browserFlow } from './browser.mjs';
import { waitFor } from './wait-for.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const origin = 'http://localhost:18300';
async function runWeb(secrets, scenario) {
  const operator = await setupOperator(secrets, origin, scenario.fixture.tr.id);
  const child = spawn(
    process.execPath,
    [
      'node_modules/next/dist/bin/next',
      'dev',
      '-H',
      '127.0.0.1',
      '-p',
      '18300',
    ],
    {
      cwd: root + 'apps/web',
      stdio: ['ignore', 'ignore', 'inherit'],
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        NEXT_TELEMETRY_DISABLED: '1',
        AUTH_SECRET: randomBytes(32).toString('hex'),
        AUTH_URL: origin,
        AUTH_TRUST_HOST: 'true',
        AUTH_KEYCLOAK_ID: 'mini-pms-nextjs',
        AUTH_KEYCLOAK_SECRET: '',
        AUTH_KEYCLOAK_ISSUER: issuer,
        API_GATEWAY_URL: gateway + '/api',
        NEXT_PUBLIC_GATEWAY_WS_URL: gateway,
      },
    },
  );
  const exited = once(child, 'exit');
  try {
    await waitFor(
      async (signal) => {
        if (child.exitCode !== null || child.signalCode)
          throw new Error('Next.js başlatılamadı');
        const response = await fetch(origin + '/login', { signal }).catch(
          (error) => {
            if (error.cause?.code === 'ECONNREFUSED') return null;
            throw error;
          },
        );
        if (!response) return false;
        await response.body?.cancel();
        if (!response.ok) throw new Error('Login HTTP ' + response.status);
        return true;
      },
      { label: 'Web' },
    );
    await browserFlow(origin, operator, scenario);
  } finally {
    child.kill();
    const timer = setTimeout(() => child.kill('SIGKILL'), 5000);
    try {
      await exited;
    } finally {
      clearTimeout(timer);
    }
  }
}

execFileSync(
  'pnpm',
  [
    'exec',
    'nx',
    'run-many',
    '-t',
    'build',
    '-p',
    'simulator',
    'api-gateway',
    'ingestion-service',
    'unit-service',
    'calculation-service',
    'alarm-service',
    'report-service',
  ],
  {
    cwd: root,
    stdio: 'inherit',
    env: { ...process.env, NX_DAEMON: 'false', NX_ISOLATE_PLUGINS: 'false' },
  },
);
await withInfrastructure(({ secrets }) =>
  runApiFlow(secrets, (scenario) => runWeb(secrets, scenario)),
);
