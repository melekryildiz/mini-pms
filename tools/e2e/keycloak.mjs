import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';

const base = 'http://127.0.0.1:18080';
export const issuer = 'http://localhost:18080/realms/mini-pms';
const clientId = 'mpms-e2e';

async function request(path, options) {
  const response = await fetch(base + path, {
    ...options,
    redirect: 'error',
    signal: AbortSignal.timeout(10000),
  });
  // Kimlik bilgilerini içerebilecek yanıtları hata loguna yazma.
  if (!response.ok)
    throw new Error(`Keycloak ${path}: HTTP ${response.status}`);
  return response;
}

async function token(realm, fields) {
  const response = await request(
    '/realms/' + realm + '/protocol/openid-connect/token',
    {
      method: 'POST',
      body: new URLSearchParams(fields),
    },
  );
  const { access_token: accessToken } = await response.json();
  assert.ok(accessToken, 'Keycloak erişim tokenı eksik');
  return accessToken;
}

async function adminAccess(secrets) {
  const adminToken = await token('master', {
    grant_type: 'password',
    client_id: 'admin-cli',
    username: 'e2e-admin',
    password: secrets.E2E_KEYCLOAK_ADMIN_PASSWORD,
  });
  const admin = (path, method = 'GET', body) =>
    request('/admin/realms/mini-pms/' + path, {
      method,
      headers: {
        Authorization: 'Bearer ' + adminToken,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    });
  const read = async (path) => (await admin(path)).json();
  return { admin, read };
}

export async function setupOperator(secrets, origin, unitId) {
  const { admin, read } = await adminAccess(secrets);
  const [web] = await read('clients?clientId=mini-pms-nextjs');
  const path = 'clients/' + web.id;
  const client = await read(path);
  await admin(path, 'PUT', {
    ...client,
    redirectUris: [origin + '/api/auth/callback/keycloak'],
    webOrigins: [origin],
  });
  // Keycloak tanımsız profil alanlarını normal kullanıcılarda yok sayabilir.
  const profile = await read('users/profile');
  if (!profile.attributes.some((a) => a.name === 'unit_ids')) {
    profile.attributes.push({
      name: 'unit_ids',
      multivalued: true,
      permissions: { view: ['admin'], edit: ['admin'] },
    });
    await admin('users/profile', 'PUT', profile);
  }
  const username = 'e2e-operator';
  const password = randomBytes(24).toString('hex');
  const created = await admin('users', 'POST', {
    username,
    firstName: 'Test',
    lastName: 'Operator',
    email: 'operator@example.test',
    emailVerified: true,
    enabled: true,
    attributes: { unit_ids: [String(unitId)] },
    credentials: [{ type: 'password', value: password, temporary: false }],
  });
  const id = created.headers.get('location')?.split('/').pop();
  assert.ok(id, 'Test kullanıcısı oluşturulamadı');
  await admin('users/' + id + '/role-mappings/realm', 'POST', [
    await read('roles/operator'),
  ]);
  const saved = await read('users/' + id);
  assert.deepEqual(saved.attributes?.unit_ids, [String(unitId)]);
  return { username, password };
}

export async function setupClient(secrets, checkAudience) {
  const { admin, read } = await adminAccess(secrets);
  const secret = randomBytes(32).toString('hex');
  // Geliştirme realm dosyasını değiştirmeden geçici istemci oluştur.
  await admin('clients', 'POST', {
    clientId,
    secret,
    protocol: 'openid-connect',
    enabled: true,
    publicClient: false,
    serviceAccountsEnabled: true,
    standardFlowEnabled: false,
    directAccessGrantsEnabled: false,
    implicitFlowEnabled: false,
    defaultClientScopes: ['basic', 'roles', 'profile', 'service_account'],
  });
  const [client] = await read('clients?clientId=' + clientId);
  const path = 'clients/' + client.id;
  const account = await read(path + '/service-account-user');
  const operator = await read('roles/operator');
  await admin('users/' + account.id + '/role-mappings/realm', 'POST', [
    operator,
  ]);
  const getToken = () =>
    token('mini-pms', {
      grant_type: 'client_credentials',
      client_id: clientId,
      client_secret: secret,
    });
  const scope = (await read('client-scopes')).find(
    (s) => s.name === 'mini-pms-api-scope',
  );
  assert.ok(scope, 'API audience scope eksik');
  const scopePath = path + '/default-client-scopes/' + scope.id;
  const assigned = (await read(path + '/default-client-scopes')).some(
    (s) => s.id === scope.id,
  );
  if (checkAudience) {
    if (assigned) await admin(scopePath, 'DELETE');
    await checkAudience(await getToken(), 401);
  }
  if (!assigned || checkAudience) await admin(scopePath, 'PUT');
  if (checkAudience) await checkAudience(await getToken(), 200);
  // Yeni birim yetkisi ancak yeniden alınan token üzerinde görülür.
  async function grantUnits(ids) {
    await admin('users/' + account.id, 'PUT', {
      attributes: { ...account.attributes, unit_ids: ids.map(String) },
    });
    return getToken();
  }
  return { getToken, grantUnits, accountId: account.id };
}
