// TEST ONLY: plays Crispr One (its issuer is the https address, reached here over IDENTITY_URL) and one app, for from-nothing.sh. Runs in the app's own image, which has "jose".
import { createServer } from 'node:http';
import { exportJWK, generateKeyPair, SignJWT } from '/app/node_modules/jose/dist/webapi/index.js';
const ISS = 'https://one.example', { publicKey, privateKey } = await generateKeyPair('ES256'), jwk = { ...(await exportJWK(publicKey)), kid: 'k', alg: 'ES256' };
const sign = (c, aud) => new SignJWT(c).setProtectedHeader({ alg: 'ES256', kid: 'k' }).setIssuer(ISS).setAudience(aud).setSubject('11111111-1111-4111-8111-111111111111').setIssuedAt().setExpirationTime('10m').sign(privateKey);
createServer(async (q, r) => {
  const json = (v, s = 200) => { r.writeHead(s, { 'content-type': 'application/json' }); r.end(JSON.stringify(v)); };
  if (q.url === '/.well-known/openid-configuration') return json({ issuer: ISS, authorization_endpoint: `${ISS}/oidc/auth`, token_endpoint: `${ISS}/oidc/token`, jwks_uri: `${ISS}/oidc/jwks`, end_session_endpoint: `${ISS}/oidc/session/end` });
  if (q.url === '/oidc/jwks') return json({ keys: [jwk] });
  if (q.url === '/oidc/token') {                                    // the "code" says who comes and the nonce:  <role>~<nonce>
    let b = ''; for await (const p of q) b += p;
    const [role, nonce] = new URLSearchParams(b).get('code').split('~');
    return json({ access_token: await sign({ roles: [role], acr: 'urn:crisper:mfa' }, 'urn:crisper:api'), id_token: await sign({ nonce, name: 'Test Person', auth_time: Math.floor(Date.now() / 1000) }, 'staff-hub') });
  }
  if (q.url === '/v1/moderation/summary') return q.headers.authorization ? json({ app: 'content-portal', items: [{ kind: 'uploads', label: 'Papers waiting', waiting: 12, oldest_at: new Date(Date.now() - 3 * 86400000).toISOString(), path: '/moderate' }] }) : json({}, 401);
  json({}, 404);
}).listen(9000);
