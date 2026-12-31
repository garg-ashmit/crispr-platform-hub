import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { createHash, randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import pg from 'pg';
import { buildApp } from '../src/app.js';
import { loadConfig, type Config } from '../src/config.js';
import { oneStub } from '../dev/one-stub.mjs';

export const DB = process.env.TEST_DATABASE_URL;
export const MFA = 'urn:crisper:mfa';
const listen = async (f: (q: IncomingMessage, r: ServerResponse) => unknown) => {
  const s = createServer((q, r) => void Promise.resolve(f(q, r)).catch((e) => { r.statusCode = 500; r.end(String(e)); }));
  await new Promise<void>((ok) => s.listen(0, '127.0.0.1', ok));
  return { url: `http://127.0.0.1:${(s.address() as AddressInfo).port}`, close: () => { s.closeAllConnections(); s.close(); } };
};

/** A person as Crispr One knows them. */
export interface Person { sub: string; name?: string; roles: string[]; acr?: string }
export const person = (roles: string[], acr: string | null = MFA, name = 'Mira Berg'): Person => ({ sub: randomUUID(), name, roles, ...(acr ? { acr } : {}) });

/** Stand-in for Crispr One: real ES256 tokens, PKCE checked. `next` can spoil them. */
export async function issuer() {
  const keys = await generateKeyPair('ES256', { extractable: true }), other = await generateKeyPair('ES256');
  const jwk = { ...(await exportJWK(keys.publicKey)), kid: 'k', alg: 'ES256', use: 'sig' };
  const codes = new Map<string, { who: Person; q: URLSearchParams }>();
  const o = { down: false, api: oneStub(), spoil: {} as { idAud?: string; accessAud?: string; accessSub?: string; accessIss?: string; accessSeconds?: number; badKey?: boolean; nonce?: string; authTime?: number; noAccess?: boolean }, accessExtra: {} as Record<string, unknown>, url: '', sessions: [] as string[] };
  const sign = (claims: Record<string, unknown>, aud: string, sub: string, seconds: number, iss = o.url) =>
    new SignJWT(claims).setProtectedHeader({ alg: 'ES256', kid: 'k' }).setIssuer(iss).setAudience(aud).setSubject(sub).setIssuedAt().setExpirationTime(Math.floor(Date.now() / 1000) + seconds).sign(o.spoil.badKey ? other.privateKey : keys.privateKey);
  const token = (who: Person, seconds = 600) => sign({ name: who.name, roles: who.roles, email: 'secret@example.test', ...(who.acr ? { acr: who.acr } : {}), ...o.accessExtra }, o.spoil.accessAud ?? 'urn:crisper:api', o.spoil.accessSub ?? who.sub, o.spoil.accessSeconds ?? seconds, o.spoil.accessIss);
  const srv = await listen(async (q, r) => {
    if (o.down) { q.socket.destroy(); return; }
    const json = (v: unknown, s = 200) => { r.statusCode = s; r.setHeader('content-type', 'application/json'); r.end(JSON.stringify(v)); };
    if (await o.api.handle(q, r, (t) => { try { return JSON.parse(Buffer.from(t.split('.')[1]!, 'base64url').toString()); } catch { return undefined; } })) return;
    if (q.url === '/.well-known/openid-configuration') return json({ issuer: o.url, authorization_endpoint: `${o.url}/oidc/auth`, token_endpoint: `${o.url}/oidc/token`, jwks_uri: `${o.url}/oidc/jwks`, end_session_endpoint: `${o.url}/oidc/session/end` });
    if (q.url === '/oidc/jwks') return json({ keys: [jwk] });
    if (q.url === '/oidc/token') {
      let b = ''; for await (const p of q) b += p;
      const f = new URLSearchParams(b), g = codes.get(f.get('code') ?? ''); codes.delete(f.get('code') ?? '');
      if (!g || createHash('sha256').update(f.get('code_verifier') ?? '').digest('base64url') !== g.q.get('code_challenge') || f.get('redirect_uri') !== g.q.get('redirect_uri')) return json({ error: 'invalid_grant' }, 400);
      return json({ ...(o.spoil.noAccess ? {} : { access_token: await token(g.who) }), id_token: await sign({ nonce: o.spoil.nonce ?? g.q.get('nonce'), name: g.who.name, roles: g.who.roles, auth_time: o.spoil.authTime ?? Math.floor(Date.now() / 1000) }, o.spoil.idAud ?? 'staff-hub', g.who.sub, 3600), expires_in: 600, token_type: 'Bearer' });
    }
    json({}, 404);
  });
  o.url = srv.url;
  /** The person signs in on Crispr One's page: gives the address the browser is sent back to. */
  const approve = (authUrl: string, who: Person) => { const q = new URL(authUrl).searchParams, code = randomUUID(); codes.set(code, { who, q }); return `/callback?code=${code}&state=${q.get('state')}`; };
  return Object.assign(o, { approve, token, close: srv.close });
}

export type Reply = unknown | ((q: IncomingMessage, r: ServerResponse) => unknown);
/** A stand-in app; remembers what it was asked. */
export async function fakeApp(reply: Reply) {
  const o = { reply, seen: [] as { url: string; auth: string; id: string }[], url: '', close: () => {} };
  const s = await listen((q, r) => {
    o.seen.push({ url: q.url!, auth: String(q.headers.authorization), id: String(q.headers['x-request-id']) });
    if (typeof o.reply === 'function') return (o.reply as (q: IncomingMessage, r: ServerResponse) => unknown)(q, r);
    r.setHeader('content-type', 'application/json'); r.end(typeof o.reply === 'string' ? o.reply : JSON.stringify(o.reply));
  });
  o.url = s.url; o.close = s.close;
  return o;
}

export function settings(env: Record<string, string>): Config {
  return loadConfig({ DATABASE_URL: DB ?? 'postgres://x', SESSION_SECRET: 'x'.repeat(40), ...env });
}
export const pool = () => new pg.Pool({ connectionString: DB, max: 5 });

/** A browser: keeps cookies, follows nothing by itself. */
export class Browser {
  jar = new Map<string, string>();
  constructor(public app: ReturnType<typeof buildApp>) {}
  async go(url: string, o: { method?: 'GET' | 'POST'; body?: string; headers?: Record<string, string> } = {}) {
    const res = await this.app.inject({ method: o.method ?? 'GET', url, headers: { cookie: [...this.jar].map(([k, v]) => `${k}=${v}`).join('; '), ...(o.body ? { 'content-type': 'application/x-www-form-urlencoded' } : {}), ...o.headers }, ...(o.body ? { payload: o.body } : {}) });
    for (const c of [res.headers['set-cookie'] ?? []].flat()) { const [k, v] = c.split(';')[0]!.split('=') as [string, string]; if (/Max-Age=0/.test(c)) this.jar.delete(k); else this.jar.set(k, v); }
    return res;
  }
  /** / -> Crispr One -> /callback */
  async signIn(one: Awaited<ReturnType<typeof issuer>>, who: Person) {
    const to = await this.go('/');
    return this.go(one.approve(to.headers.location as string, who));
  }
}
