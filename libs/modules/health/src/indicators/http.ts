export async function keycloak() {
  const issuer = process.env.KEYCLOAK_ISSUER;
  if (!issuer) return false;
  const res = await fetch(
    issuer.replace(/\/$/, '') + '/.well-known/openid-configuration',
    { signal: AbortSignal.timeout(2000), redirect: 'error' },
  );
  if (!res.ok) {
    await res.body?.cancel();
    return false;
  }
  return ((await res.json()) as { issuer?: string }).issuer === issuer;
}

export async function jsreport() {
  const url = (process.env.JSREPORT_URL ?? 'http://localhost:5488').replace(
    /\/$/,
    '',
  );
  const res = await fetch(url + '/api/ping', {
    signal: AbortSignal.timeout(2000),
    redirect: 'error',
  });
  await res.body?.cancel();
  return res.ok;
}
