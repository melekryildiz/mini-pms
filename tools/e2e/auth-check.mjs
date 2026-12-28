import assert from 'node:assert/strict';
import { withInfrastructure } from './infra.mjs';
import { issuer, setupClient } from './keycloak.mjs';
import { gateway, withServices } from './services.mjs';
async function checkAudience(accessToken, expected) {
  // Claim kontrolü test önkoşuludur. İmzayı gerçek Gateway doğrular.
  const claims = JSON.parse(
    Buffer.from(accessToken.split('.')[1], 'base64url').toString(),
  );
  assert.equal(claims.iss, issuer);
  assert.equal(claims.azp, 'mpms-e2e');
  assert.ok(claims.realm_access.roles.includes('operator'));
  assert.ok(!claims.realm_access.roles.includes('admin'));
  assert.equal(
    [].concat(claims.aud).includes('mini-pms-api'),
    expected === 200,
  );
  const res = await fetch(gateway + '/api/auth/me', {
    headers: { Authorization: 'Bearer ' + accessToken },
    signal: AbortSignal.timeout(5000),
  });
  assert.equal(res.status, expected);
  if (res.ok) assert.ok((await res.json()).roles.includes('operator'));
  else await res.body?.cancel();
  console.log(
    'mpms-e2e /api/auth/me',
    expected === 200 ? 'API audience var' : 'API audience yok',
    res.status,
  );
}

await withInfrastructure(({ secrets }) =>
  withServices(secrets, ['api-gateway'], () =>
    setupClient(secrets, checkAudience),
  ),
);
