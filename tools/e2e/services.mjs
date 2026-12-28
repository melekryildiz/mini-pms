import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { waitFor } from './wait-for.mjs';
import { fileURLToPath } from 'node:url';
import { issuer } from './keycloak.mjs';

const ports = {
  'api-gateway': 18301,
  'unit-service': 18303,
  'ingestion-service': 18304,
  'calculation-service': 18305,
  'alarm-service': 18306,
  'report-service': 18307,
};
export const gateway = 'http://127.0.0.1:' + ports['api-gateway'];

async function ready(name, child) {
  await waitFor(
    async (signal) => {
      if (child.exitCode !== null || child.signalCode)
        throw new Error(name + ' başlatılamadı');
      const res = await fetch('http://127.0.0.1:' + ports[name] + '/health', {
        signal: AbortSignal.any([signal, AbortSignal.timeout(3000)]),
      }).catch((error) => {
        if (
          error.cause?.code === 'ECONNREFUSED' ||
          error.name === 'TimeoutError'
        )
          return null;
        throw error;
      });
      if (!res) return false;
      await res.body?.cancel();
      if (res.status === 503) return false;
      if (!res.ok) throw new Error(name + ' /health HTTP ' + res.status);
      return true;
    },
    { label: name + ' hazırlığı', timeout: 40000, interval: 500 },
  );
}

export function brokerEnv(secrets) {
  return {
    PATH: process.env.PATH,
    KAFKA_BROKERS: '127.0.0.1:19092',
    RABBITMQ_URL:
      'amqp://e2e:' + secrets.E2E_RABBITMQ_PASSWORD + '@127.0.0.1:15673',
  };
}

export async function withServices(secrets, names, run) {
  const children = [];
  try {
    for (const name of names) {
      if (!Object.hasOwn(ports, name))
        throw new Error('Bilinmeyen servis: ' + name);
      const child = spawn(
        process.execPath,
        ['apps/' + name + '/dist/main.js'],
        {
          cwd: fileURLToPath(new URL('../../', import.meta.url)),
          stdio: [
            'ignore',
            process.env.E2E_DEBUG === '1' ? 'inherit' : 'ignore',
            'inherit',
          ],
          env: {
            ...brokerEnv(secrets),
            [name.replaceAll('-', '_').toUpperCase() + '_PORT']: String(
              ports[name],
            ),
            KEYCLOAK_ISSUER: issuer,
            ...(['api-gateway', 'report-service'].includes(name)
              ? {
                  JSREPORT_URL: 'http://127.0.0.1:15488',
                  JSREPORT_ADMIN: 'e2e-admin',
                  JSREPORT_PASSWORD: secrets.E2E_JSREPORT_PASSWORD,
                }
              : {}),
            REDIS_HOST: '127.0.0.1',
            REDIS_PORT: '16379',
            DB_HOST: '127.0.0.1',
            DB_PORT: '15432',
            POSTGRES_DB: 'mpms_e2e',
            POSTGRES_USER: 'mpms_e2e',
            POSTGRES_PASSWORD: secrets.E2E_POSTGRES_PASSWORD,
            NEO4J_URI: 'bolt://127.0.0.1:17687',
            NEO4J_USERNAME: 'neo4j',
            NEO4J_DATABASE: 'neo4j',
            NEO4J_PASSWORD: secrets.E2E_NEO4J_PASSWORD,
          },
        },
      );
      children.push({ child, exited: once(child, 'exit') });
      await ready(name, child);
    }
    return await run();
  } finally {
    await Promise.all(
      children.map(async ({ child, exited }) => {
        child.kill();
        const timer = setTimeout(() => child.kill('SIGKILL'), 5000);
        try {
          await exited;
        } finally {
          clearTimeout(timer);
        }
      }),
    );
  }
}
