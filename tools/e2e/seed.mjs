import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { withInfrastructure } from './infra.mjs';
import { setupClient } from './keycloak.mjs';
import { gateway, withServices } from './services.mjs';

export async function seedTestData(accessToken) {
  async function api(path, body) {
    const method = body ? 'POST' : 'GET';
    const res = await fetch(gateway + '/api/' + path, {
      method,
      headers: {
        Authorization: 'Bearer ' + accessToken,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(12000),
    });
    const data = await res.json();
    assert.equal(
      res.status,
      body ? 201 : 200,
      method +
        ' ' +
        path +
        ' HTTP ' +
        res.status +
        ' ' +
        (data.message ?? '') +
        ' correlationId=' +
        res.headers.get('x-correlation-id'),
    );
    // Unit oluşturma yanıtı { success, data, message } biçimindedir.
    const record = data.data ?? data;
    assert.match(String(record.id), /^[1-9]\d*$/, path + ' ID eksik');
    return record;
  }
  // Üst kayıtların kimliği oluşmadan alt kayıtları başlatma.
  const tm = await api('units', {
    organization_unit_type_id: '1',
    code: 'E2E-TM-001',
    name: 'Test Trafo Merkezi',
  });
  const tr = await api('units', {
    organization_unit_type_id: '2',
    parent_id: tm.id,
    code: 'E2E-TR-001',
    name: 'Test Trafosu',
  });
  const [meter, limit] = await Promise.all([
    api('devices', {
      organization_unit_id: tr.id,
      serial_no: 'E2E-METER-001',
      role: 'MAIN',
      multiplier: '1',
    }),
    api('reactive-limits', {
      organization_unit_id: tr.id,
      limit_type: 'INDUCTIVE',
      limit_value: '20',
      valid_from: '2020-01-01T00:00:00.000Z',
      valid_to: null,
    }),
  ]);
  // Oluşturma yanıtından bağımsız olarak kayıtları Gateway üzerinden tekrar oku.
  const [station, transformer, device, threshold] = await Promise.all([
    api('units/' + tm.id),
    api('units/' + tr.id),
    api('devices/' + meter.id),
    api('reactive-limits/' + limit.id),
  ]);
  assert.equal(station.code, 'E2E-TM-001');
  assert.equal(transformer.parent_id, station.id);
  assert.equal(device.organization_unit_id, transformer.id);
  assert.equal(device.role, 'MAIN');
  assert.equal(device.serial_no, 'E2E-METER-001');
  assert.equal(threshold.organization_unit_id, transformer.id);
  assert.equal(threshold.limit_type, 'INDUCTIVE');
  assert.equal(Number(threshold.limit_value), 20);
  console.log('API seed doğrulandı', {
    tm: tm.id,
    tr: tr.id,
    meter: meter.id,
    limit: limit.id,
  });
  return { tm, tr, meter, limit };
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  await withInfrastructure(({ secrets }) =>
    withServices(secrets, ['unit-service', 'api-gateway'], async () => {
      const { getToken } = await setupClient(secrets);
      await seedTestData(await getToken());
    }),
  );
}
