// Try the staff app without Crispr One:   npm run demo   and open http://localhost:18700
// The login page here is a stand-in that lets everybody in as anybody. It lives only in this file; the app refuses such a login at a real address.
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import pg from 'pg';
import { buildApp } from '../dist/app.js';
import { loadConfig } from '../dist/config.js';
import { appsStub } from './apps-stub.mjs';
import { oneStub } from './one-stub.mjs';

// DEMO_HOST: an address of this computer, to try it on a phone in the same private network. Everybody who reaches it gets in, so never a public one.
const HOST = process.env.DEMO_HOST ?? 'localhost', LISTEN = process.env.DEMO_HOST ?? '127.0.0.1', APP = `http://${HOST}:18700`;
const ISS = `http://${HOST}:18080`, { publicKey, privateKey } = await generateKeyPair('ES256'), jwk = { ...(await exportJWK(publicKey)), kid: 'k', alg: 'ES256' }, codes = new Map(), stub = oneStub();
const who = (token) => { try { return JSON.parse(Buffer.from(token.split('.')[1], 'base64url')); } catch { return undefined; } };          // the stand-in believes every token
const sign = (claims, aud, sub) => new SignJWT(claims).setProtectedHeader({ alg: 'ES256', kid: 'k' }).setIssuer(ISS).setAudience(aud).setSubject(sub).setIssuedAt().setExpirationTime('10m').sign(privateKey);
const json = (r, v, s = 200) => { r.writeHead(s, { 'content-type': 'application/json' }); r.end(JSON.stringify(v)); };
createServer(async (q, r) => {
  if (await stub.handle(q, r, who)) return;
  const u = new URL(q.url, ISS), p = u.searchParams;
  if (u.pathname === '/.well-known/openid-configuration') return json(r, { issuer: ISS, authorization_endpoint: `${ISS}/auth`, token_endpoint: `${ISS}/token`, jwks_uri: `${ISS}/jwks`, end_session_endpoint: `${ISS}/end` });
  if (u.pathname === '/jwks') return json(r, { keys: [jwk] });
  if (u.pathname === '/end') { r.writeHead(303, { location: `${APP}/` }); return r.end(); }
  if (u.pathname === '/auth' && p.get('redirect_uri') === `${APP}/callback`) {
    r.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    return r.end('<meta name="viewport" content="width=device-width"><title>Stand-in login</title><body style="font:16px sans-serif;max-width:30em;margin:3em auto"><h1>Stand-in login</h1><p>Who are you?</p>' + [['admin', 1], ['moderator', 1], ['moderator', 0], ['student', 1]].map(([role, mfa]) => {
      const code = randomUUID(); codes.set(code, { role, mfa, nonce: p.get('nonce') });
      return `<p><a href="${APP}/callback?code=${code}&state=${encodeURIComponent(p.get('state'))}">${role}${mfa ? '' : ', without a second factor'}</a></p>`;
    }).join(''));
  }
  if (u.pathname === '/token') {
    let b = ''; for await (const x of q) b += x;
    const code = new URLSearchParams(b).get('code'), c = codes.get(code); codes.delete(code);
    if (!c) return json(r, { error: 'invalid_grant' }, 400);
    const sub = randomUUID();
    return json(r, { id_token: await sign({ nonce: c.nonce, name: 'Demo Person', auth_time: Math.floor(Date.now() / 1000) }, 'staff-hub', sub), access_token: await sign({ name: 'Demo Person', auth_time: Math.floor(Date.now() / 1000), roles: [c.role], ...(c.mfa ? { acr: 'urn:crisper:mfa' } : {}) }, 'urn:crisper:api', sub) });
  }
  json(r, {}, 404);
}).listen(18080, LISTEN);

/** An app with fixed numbers; no items: it never answers. */
const app = (id, items) => new Promise((ok) => { const s = createServer((_q, r) => { if (items) json(r, { app: id, items: items.map(([label, waiting, minutes]) => ({ kind: 'demo', label, waiting, oldest_at: waiting ? new Date(Date.now() - minutes * 60_000).toISOString() : null, path: '/moderate' })) }); }).listen(0, '127.0.0.1', () => ok(`http://127.0.0.1:${s.address().port}`)); });
const apps = appsStub(), real = (id) => new Promise((ok) => { const s = createServer(apps.handler(id, who)).listen(0, '127.0.0.1', () => ok(`http://127.0.0.1:${s.address().port}`)); });
const APPS = JSON.stringify([
  { id: 'content-portal', name: 'Library', url: process.env.DEMO_LIBRARY_URL ?? 'http://localhost:18100', api: process.env.DEMO_LIBRARY ?? await real('content-portal') },
  { id: 'rental-service', name: 'Rentals', url: 'http://localhost:18400', api: await real('rental-service') },
  { id: 'game-lobbies', name: 'Game Lobbies', url: 'http://localhost:18500', api: await app('game-lobbies', [['Player reports', 2, 1500]]) },
  { id: 'authbahn', name: 'AuthBahn', url: 'http://localhost:18990', api: await real('authbahn') }]);
const DATABASE_URL = process.env.DATABASE_URL ?? 'postgres://staff_app:test@127.0.0.1:55462/staff';
// The app itself refuses a stand-in login anywhere but on localhost; only this demo sets another address afterwards.
const staff = buildApp({ ...loadConfig({ DATABASE_URL, SESSION_SECRET: process.env.SESSION_SECRET ?? randomUUID() + randomUUID(), OIDC_ISSUER: ISS, APPS, LOG_LEVEL: 'warn', CREATED_BY: process.env.CREATED_BY, REPO_URL: process.env.REPO_URL ?? 'https://github.com/' }), publicUrl: APP }, new pg.Pool({ connectionString: DATABASE_URL }));
staff.server.prependListener('request', (_q, r) => { const w = r.writeHead; r.writeHead = (s, h) => w.call(r, s, { ...h, 'cache-control': 'no-store' }); });          // a changed style sheet is seen at once
await staff.listen({ host: LISTEN, port: 18700 });
console.log(`Open ${APP}      (stop: Ctrl+C, then dev/test-pg.sh stop)`);
