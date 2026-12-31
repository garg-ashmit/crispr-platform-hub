import { createHash } from 'node:crypto';
import { createRemoteJWKSet, errors, jwtVerify, type JWTPayload, type JWTVerifyGetKey } from 'jose';
import type { Pool } from 'pg';
import type { Config } from './config.js';
import { hash, random, sealer } from './seal.js';

/**
 * Sign-in with Crispr One: code flow with PKCE, no client secret. Only a moderator or admin who proved a second factor gets a session.
 * The access token lives about 10 minutes and we keep no refresh token: when it is over, the browser goes to Crispr One and comes straight back with a new one.
 * So a role that was taken away is gone here after 10 minutes at the latest.
 */
/** until: when the access token ends and the browser has to look in at Crispr One */
export interface Staff { until: Date; sub: string; name: string; admin: boolean; csrf: string; accessToken: string }
export type Found = { state: 'ok'; staff: Staff; draft: boolean } | { state: 'renew'; sub: string; until: Date; csrf: string } | { state: 'none' } | { state: 'ended' };

/** What somebody typed when the token was just over: kept, encrypted, until the new token is there. Never an authenticator code. */
export interface Draft { path: string; fields: Record<string, string> }

/** Shown to the person; the reason goes into the log. */
export class SignInError extends Error {
  constructor(readonly kind: 'expired' | 'failed' | 'unavailable', message: string) { super(message); }
}

interface Discovery { issuer: string; authorization_endpoint: string; token_endpoint: string; jwks_uri: string; end_session_endpoint?: string }
interface Flow { state: string; verifier: string; nonce: string; at: number; mustLogin: boolean; back: string; sub?: string; until?: number }
interface Sealed { name: string; admin: boolean; access: string; id: string }

const MFA = 'urn:crisper:mfa', AUDIENCE = 'urn:crisper:api';
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
const rebase = (url: string, origin: string): string => { const u = new URL(url); return new URL(u.pathname + u.search, origin).toString(); };

export class Auth {
  private disc?: Discovery;
  private keys?: JWTVerifyGetKey;
  private box: ReturnType<typeof sealer>;

  constructor(private pool: Pool, private c: Config) { this.box = sealer(c.sessionSecret); }

  private get redirectUri() { return `${this.c.publicUrl}/callback`; }

  async discovery(): Promise<Discovery> {
    if (this.disc) return this.disc;
    const { issuer, identityUrl } = this.c;
    const doc = `${issuer}/.well-known/openid-configuration`;
    try {
      const res = await fetch(identityUrl ? rebase(doc, identityUrl) : doc, { signal: AbortSignal.timeout(5000), redirect: 'error' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      let d = (await res.json()) as Discovery;
      if (d.issuer !== issuer) throw new Error('its issuer is not OIDC_ISSUER');
      // The browser needs the public addresses, this server the internal ones.
      if (identityUrl) d = { ...d, authorization_endpoint: rebase(d.authorization_endpoint, issuer), token_endpoint: rebase(d.token_endpoint, identityUrl), jwks_uri: rebase(d.jwks_uri, identityUrl), ...(d.end_session_endpoint ? { end_session_endpoint: rebase(d.end_session_endpoint, issuer) } : {}) };
      this.keys = createRemoteJWKSet(new URL(d.jwks_uri), { timeoutDuration: 5000 });
      return (this.disc = d);
    } catch (e) { throw new SignInError('unavailable', `Crispr One cannot be asked: ${(e as Error).message}`); }
  }

  /** Begins a sign-in. mustLogin: Crispr One must really ask again (our session ended). renew: only a new token for a running session. */
  async begin(o: { mustLogin?: boolean; back?: string; renew?: { sub: string; until: Date } }): Promise<{ url: string; state: string; flow: string }> {
    const d = await this.discovery();
    const f: Flow = { state: random(), verifier: random(), nonce: random(16), at: Date.now(), mustLogin: o.mustLogin === true, back: o.back ?? '/', ...(o.renew ? { sub: o.renew.sub, until: o.renew.until.getTime() } : {}) };
    const u = new URL(d.authorization_endpoint);
    u.search = new URLSearchParams({
      client_id: this.c.clientId, response_type: 'code', redirect_uri: this.redirectUri, scope: 'openid profile email roles', state: f.state, nonce: f.nonce,
      code_challenge: createHash('sha256').update(f.verifier).digest('base64url'), code_challenge_method: 'S256', ...(o.mustLogin ? { prompt: 'login' } : {}),
    }).toString();
    return { url: u.toString(), state: f.state, flow: this.box.seal(f, 'sign-in').toString('base64url') };
  }

  private async verify(token: string, audience: string): Promise<JWTPayload> {
    try {
      return (await jwtVerify(token, this.keys!, { issuer: this.c.issuer, audience, algorithms: ['ES256'], requiredClaims: ['sub', 'exp'], clockTolerance: 5 })).payload;
    } catch (e) {
      if (!(e instanceof errors.JOSEError) || e instanceof errors.JWKSTimeout) throw new SignInError('unavailable', 'the keys of Crispr One cannot be read');
      throw new SignInError('failed', `a token is not valid (${e.code})`);
    }
  }

  /** Ends a sign-in. undefined: a real person, but not staff with a second factor. No session is made then. */
  async finish(code: string, state: string, cookie: string | undefined, oldSession: string | undefined): Promise<{ id: string; sub: string; back: string } | undefined> {
    // The cookie proves that this browser began this sign-in. The code works once: Crispr One sees to that.
    const flow = cookie ? this.box.open<Flow>(Buffer.from(cookie, 'base64url'), 'sign-in') : undefined;
    if (!flow || flow.state !== state || flow.at < Date.now() - 900_000) throw new SignInError('expired', 'unknown or old sign-in');
    const d = await this.discovery();
    let tok: { id_token?: unknown; access_token?: unknown };
    try {
      const res = await fetch(d.token_endpoint, {
        method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, signal: AbortSignal.timeout(8000), redirect: 'error',
        body: new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: this.redirectUri, code_verifier: flow.verifier, client_id: this.c.clientId }),
      });
      if (!res.ok) throw new SignInError('failed', `the code was refused (HTTP ${res.status})`);
      tok = (await res.json()) as typeof tok;
    } catch (e) { throw e instanceof SignInError ? e : new SignInError('unavailable', `Crispr One cannot be asked: ${(e as Error).message}`); }
    if (typeof tok.id_token !== 'string' || typeof tok.access_token !== 'string') throw new SignInError('failed', 'tokens are missing');
    const id = await this.verify(tok.id_token, this.c.clientId), access = await this.verify(tok.access_token, AUDIENCE);
    if (id.nonce !== flow.nonce) throw new SignInError('failed', 'wrong nonce');
    if (id.sub !== access.sub) throw new SignInError('failed', 'the two tokens name two people');
    // The person could take "prompt=login" out of the address: the time of the sign-in is in the token.
    if (flow.mustLogin && !(Number(id.auth_time) * 1000 >= flow.at - 60_000)) throw new SignInError('failed', 'no new sign-in, although one was asked for');

    let draft: Draft | undefined;
    if (oldSession) {
      const old = hash(oldSession), { rows: [r] } = await this.pool.query<{ sub: string; draft: Buffer | null }>('DELETE FROM sessions WHERE id_hash = $1 RETURNING sub, draft', [old]);
      if (r?.draft && r.sub === access.sub) draft = this.box.open<Draft>(r.draft, `draft ${old}`);                                // never for another person
    }
    await this.pool.query('DELETE FROM sessions WHERE expires_at < now()');
    // What counts is the ACCESS token: it is what the apps look at.
    const roles = strings(access.roles), admin = roles.includes('admin');
    if (!(admin || roles.includes('moderator')) || access.acr !== MFA) return undefined;
    const accessUntil = new Date(access.exp! * 1000 - 15_000);
    if (accessUntil.getTime() < Date.now() + 30_000) throw new SignInError('failed', 'the token is over almost at once');       // would send the browser round in circles
    const sub = access.sub!, sid = random(), key = hash(sid);
    const until = flow.until && flow.sub === sub ? new Date(flow.until) : new Date(Date.now() + this.c.sessionHours * 3_600_000);
    const sealed: Sealed = { name: typeof id.name === 'string' ? id.name.slice(0, 100) : '', admin, access: tok.access_token, id: tok.id_token };
    await this.pool.query('INSERT INTO sessions (id_hash, sub, csrf, sealed, access_expires_at, expires_at, draft) VALUES ($1, $2, $3, $4, $5, $6, $7)', [key, sub, random(), this.box.seal(sealed, key), accessUntil, until, draft ? this.box.seal(draft, `draft ${key}`) : null]);
    return { id: sid, sub, back: flow.back ?? '/' };
  }

  async find(sid: string | undefined): Promise<Found> {
    if (!sid) return { state: 'none' };
    if (sid.length > 100) return { state: 'ended' };
    const key = hash(sid);
    const { rows: [s] } = await this.pool.query<{ sub: string; csrf: string; sealed: Buffer; expires_at: Date; access_expires_at: Date; fresh: boolean; has_draft: boolean }>(
      `UPDATE sessions SET last_seen_at = now() WHERE id_hash = $1 AND expires_at > now() AND last_seen_at > now() - make_interval(mins => $2)
       RETURNING sub, csrf, sealed, expires_at, access_expires_at, access_expires_at > now() AS fresh, draft IS NOT NULL AS has_draft`, [key, this.c.idleMinutes]);
    if (!s) return { state: 'ended' };
    if (!s.fresh) return { state: 'renew', sub: s.sub, until: s.expires_at, csrf: s.csrf };
    const x = this.box.open<Sealed>(s.sealed, key);
    return x ? { state: 'ok', draft: s.has_draft, staff: { until: s.access_expires_at, sub: s.sub, csrf: s.csrf, name: x.name, admin: x.admin, accessToken: x.access } } : { state: 'ended' };
  }

  async keepDraft(sid: string, d: Draft): Promise<void> {
    const key = hash(sid);
    await this.pool.query('UPDATE sessions SET draft = $2 WHERE id_hash = $1', [key, this.box.seal(d, `draft ${key}`)]);
  }

  /** Gives the draft once, and only to the page it belongs to. */
  async takeDraft(sid: string, path: string): Promise<Record<string, string> | undefined> {
    const key = hash(sid);
    const { rows: [r] } = await this.pool.query<{ draft: Buffer }>('SELECT draft FROM sessions WHERE id_hash = $1 AND draft IS NOT NULL', [key]);
    if (!r) return undefined;
    await this.pool.query('UPDATE sessions SET draft = NULL WHERE id_hash = $1', [key]);
    const d = this.box.open<Draft>(r.draft, `draft ${key}`);
    return d?.path === path ? d.fields : undefined;
  }

  /** Crispr One did not accept the token any more: the session is of no use. */
  async drop(sid: string): Promise<void> { await this.pool.query('DELETE FROM sessions WHERE id_hash = $1', [hash(sid)]); }

  /** Something the browser carries for us and cannot read or change. Tied to the person. */
  seal(value: unknown, what: string, sub: string): string { return this.box.seal(value, `${what} ${sub}`).toString('base64url'); }
  open<T>(text: string | undefined, what: string, sub: string): T | undefined { return text ? this.box.open<T>(Buffer.from(text, 'base64url'), `${what} ${sub}`) : undefined; }

  /** Ends the session here and gives the address that ends it at Crispr One too. */
  async signOut(sid: string, csrf: string): Promise<string | undefined> {
    const key = hash(sid);
    const { rows: [s] } = await this.pool.query<{ sealed: Buffer }>('DELETE FROM sessions WHERE id_hash = $1 AND csrf = $2 RETURNING sealed', [key, csrf]);
    if (!s) return undefined;
    const d = await this.discovery().catch(() => undefined), x = this.box.open<Sealed>(s.sealed, key);
    if (!d?.end_session_endpoint || !x) return '/';
    const u = new URL(d.end_session_endpoint);
    u.search = new URLSearchParams({ id_token_hint: x.id, post_logout_redirect_uri: `${this.c.publicUrl}/` }).toString();
    return u.toString();
  }
}
