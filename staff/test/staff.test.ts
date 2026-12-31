import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { sealer } from '../src/seal.js';
import { oneStub } from '../dev/one-stub.mjs';
import { Browser, DB, fakeApp, issuer, person, pool, settings, type Person } from './world.js';

const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
const item = (label: string, waiting: number, oldest_at: string | null, path = '/moderate') => ({ kind: 'k', label, waiting, oldest_at, path });

describe.skipIf(!DB)('staff app', () => {
  let one: Awaited<ReturnType<typeof issuer>>, portal: Awaited<ReturnType<typeof fakeApp>>, games: typeof portal, rent: typeof portal;
  let db: pg.Pool, app: ReturnType<typeof buildApp>, log: string[], env: Record<string, string>;
  const all = () => [portal, games, rent];
  const start = (more: Record<string, string> = {}) => buildApp(settings({ ...env, ...more }), db, { log: { write: (l) => { log.push(l); } } });

  beforeAll(async () => { one = await issuer(); portal = await fakeApp({}); games = await fakeApp({}); rent = await fakeApp({}); db = pool(); });
  afterAll(async () => { one.close(); for (const a of all()) a.close(); await db.end(); });
  beforeEach(async () => {
    await db.query('TRUNCATE sessions');
    log = []; one.spoil = {}; one.down = false; one.api = oneStub();
    portal.reply = { app: 'content-portal', items: [item('Papers waiting', 12, ago(3 * 1440 + 5)), item('Links waiting', 3, ago(301))] };
    games.reply = { app: 'game-lobbies', items: [item('Player reports', 2, ago(1500), '/mod')] };
    rent.reply = { app: 'rental-service', items: [item('Rentals with a problem', 0, null, '/admin?problems=1')] };
    for (const a of all()) a.seen = [];
    env = {
      OIDC_ISSUER: one.url, PUBLIC_URL: 'http://localhost:18700', APPS: JSON.stringify([
        { id: 'content-portal', name: 'Content Portal', url: 'https://library.example', api: portal.url },
        { id: 'game-lobbies', name: 'Game Lobbies', url: 'https://games.example', api: games.url },
        { id: 'rental-service', name: 'Rentals', url: 'https://rent.example', api: rent.url, admins_only: true }]),
    };
    app = start();
  });
  afterEach(async () => { await app.close(); });
  const signedIn = async (who: Person, a = app) => { const b = new Browser(a); const r = await b.signIn(one, who); expect(r.statusCode).toBe(303); return b; };
  const rows = async () => (await db.query('SELECT count(*)::int AS n FROM sessions')).rows[0].n as number;

  describe('who sees what, on every address', () => {
    const ADDRESSES = ['/', '/admin', '/v1/x', '/callback', '/logout', '/metrics/x'];
    it.each([
      ['student', person(['student'], null)], ['student with a second factor', person(['student'])], ['teacher', person(['teacher'])],
      ['moderator without a second factor', person(['moderator'], null)], ['admin without a second factor', person(['admin'], null)], ['moderator with another acr', person(['moderator'], 'urn:other')],
      ['nobody', person([])], ['a look-alike role', person(['Moderator', 'admins', 'moderator '])],
    ])('%s: 404, no session, no app is asked', async (_n, who) => {
      const b = new Browser(app), r = await b.signIn(one, who);
      expect(r.statusCode).toBe(404); expect(r.body).toContain('There is nothing here'); expect(r.body).not.toMatch(/moderator|staff member|second factor/i);
      expect(await rows()).toBe(0); expect(b.jar.size).toBe(0);
      expect((await b.go('/')).statusCode).toBe(303);                                   // again to Crispr One, never a page
      for (const x of ADDRESSES.slice(1)) expect((await b.go(x)).body).not.toContain('Papers waiting');
      for (const a of all()) expect(a.seen).toEqual([]);
    });
    it('without a sign-in: only the way to Crispr One, unknown addresses are 404', async () => {
      const r = await app.inject('/'), u = new URL(r.headers.location as string);
      expect([r.statusCode, u.origin, u.searchParams.get('client_id'), u.searchParams.get('code_challenge_method'), u.searchParams.get('scope'), u.searchParams.get('redirect_uri')])
        .toEqual([303, one.url, 'staff-hub', 'S256', 'openid profile email roles', 'http://localhost:18700/callback']);
      for (const x of ['/admin', '/.env', '/v1/moderation/summary', '/assets/../package.json', '/index.html']) expect((await app.inject(x)).statusCode).toBe(404);
    });
    it('moderator: what waits, oldest first; the admins\' app is not even asked', async () => {
      const b = await signedIn(person(['moderator'])), r = await b.go('/');
      expect(r.statusCode).toBe(200);
      expect(r.body.indexOf('Papers waiting')).toBeLessThan(r.body.indexOf('Player reports')); expect(r.body.indexOf('Player reports')).toBeLessThan(r.body.indexOf('Links waiting'));
      expect(r.body).toContain('22 items are waiting'); expect(r.body).toContain('>3 days<'); expect(r.body).toContain('>1 day<'); expect(r.body).toContain('>5 hours<');
      expect(r.body).toContain('href="https://library.example/moderate"'); expect(r.body).toContain('href="https://games.example/mod"');
      expect(r.body).toContain('>Moderator<'); expect(r.body).not.toContain('Rentals with a problem'); expect(rent.seen).toEqual([]);
    });
    it('admin: the admins\' app too, also with both roles; 0 stands below, not in the list', async () => {
      for (const roles of [['admin'], ['student', 'moderator', 'admin']]) {
        const r = await (await signedIn(person(roles))).go('/');
        expect(r.body).toContain('>Admin<'); expect(r.body).toContain('Nothing waiting: Rentals with a problem (Rentals)');
      }
    });
    it('every app gets the token of the person who looks, never another one', async () => {
      const A = person(['moderator']), B = person(['admin']);
      portal.reply = (q: any, r: any) => { const sub = JSON.parse(Buffer.from(String(q.headers.authorization).split('.')[1]!, 'base64url').toString()).sub; r.end(JSON.stringify({ app: 'content-portal', items: [item(`for ${sub}`, 1, ago(5))] })); };
      const a = await signedIn(A), b = await signedIn(B);
      const pages = await Promise.all(Array.from({ length: 20 }, (_, i) => (i % 2 ? b : a).go('/')));
      pages.forEach((p, i) => { const [mine, other] = i % 2 ? [B, A] : [A, B]; expect(p.body).toContain(`for ${mine.sub}`); expect(p.body).not.toContain(other.sub); expect(p.headers['cache-control']).toBe('no-store'); });
    });
  });

  describe('apps that are down, slow or answer nonsense', () => {
    const page = async () => { const b = await signedIn(person(['moderator'])); const t = Date.now(); const r = await b.go('/'); return { body: r.body, status: r.statusCode, ms: Date.now() - t }; };
    const hang = () => { /* never answers */ };
    const slowBody = (_q: any, r: any) => { r.write('{"app":"content-portal",'); };
    const good = (over: object) => ({ app: 'content-portal', items: [{ ...item('Papers waiting', 1, ago(5)), ...over }] });
    it.each<[string, unknown]>([
      ['never answers', hang], ['stops in the middle', slowBody], ['closes the connection', (q: any) => q.socket.destroy()],
      ['500', (_q: any, r: any) => { r.statusCode = 500; r.end('{}'); }], ['401', (_q: any, r: any) => { r.statusCode = 401; r.end('{}'); }], ['403', (_q: any, r: any) => { r.statusCode = 403; r.end('{}'); }],
      ['another app answers', { app: 'game-lobbies', items: [] }], ['no JSON', '<html>'], ['null', 'null'], ['no items', { app: 'content-portal' }], ['items is an object', { app: 'content-portal', items: {} }],
      ['an item is null', { app: 'content-portal', items: [null] }], ['a negative number', good({ waiting: -1 })], ['half a paper', good({ waiting: 1.5 })], ['a number as text', good({ waiting: '3' })], ['no number', good({ waiting: undefined })],
      ['a wrong time', good({ oldest_at: 'yesterday' })], ['no time field', good({ oldest_at: undefined })], ['an empty label', good({ label: ' ' })], ['a very long label', good({ label: 'x'.repeat(61) })],
      ['too many items', { app: 'content-portal', items: Array(21).fill(item('a', 1, null)) }], ['an endless answer', (_q: any, r: any) => { const t = setInterval(() => { if (!r.destroyed) r.write(' '.repeat(60_000)); else clearInterval(t); }, 1); r.on('close', () => clearInterval(t)); }],
      ...['https://evil.example/', '//evil.example/', '/\\evil.example', 'moderate', 'javascript:alert(1)', '/a b', '/"onclick=x', '/x\n', '/#x', ''].map((p): [string, unknown] => [`path ${JSON.stringify(p)}`, good({ path: p })]),
    ])('%s: "not reachable", never 0, the others are there, within 3 seconds', async (_n, reply) => {
      portal.reply = reply;
      const p = await page();
      expect(p.status).toBe(200); expect(p.ms).toBeLessThan(3000);
      expect(p.body).toContain('<b>Content Portal is not reachable.</b>'); expect(p.body).toContain('Player reports'); expect(p.body).not.toContain('Papers waiting'); expect(p.body).not.toContain('evil');
    });
    it('a redirect is not followed: the token goes nowhere else', async () => {
      const thief = await fakeApp({ app: 'content-portal', items: [] });
      portal.reply = (_q: any, r: any) => { r.statusCode = 302; r.setHeader('location', `${thief.url}/`); r.end(); };
      expect((await page()).body).toContain('Content Portal is not reachable'); expect(thief.seen).toEqual([]); thief.close();
    });
    it('all apps hang at once: still one page within 3 seconds', async () => {
      portal.reply = hang; games.reply = hang;
      const p = await page(); expect(p.ms).toBeLessThan(3000); expect(p.body).not.toContain('Nothing waits'); expect(p.body.match(/is not reachable/g)).toHaveLength(2);
    });
    it('nothing waits: says so; with one app missing it says only "in the apps that answered"', async () => {
      portal.reply = { app: 'content-portal', items: [item('Papers waiting', 0, null)] }; games.reply = { app: 'game-lobbies', items: [item('Player reports', 0, null, '/mod')] };  one.api.accounts = []; one.api.help = [];
      expect((await page()).body).toContain('Nothing waits.'); games.reply = hang; expect((await page()).body).toContain('Nothing waits in the apps that answered.');
    });
    it('text from an app is text, never HTML', async () => {
      portal.reply = good({ label: `<img src=x onerror=alert(1)>"'&` });
      const p = await page(); expect(p.body).not.toContain('<img src=x'); expect(p.body).toContain('&#60;img src=x onerror=alert(1)&#62;&#34;&#39;&#38;');
    });
    it('an unknown age is shown and not hidden; a time in the future does no harm', async () => {
      portal.reply = { app: 'content-portal', items: [item('A', 1, null), item('B', 1, new Date(Date.now() + 9e6).toISOString())] };
      const p = await page(); expect(p.body).toContain('>unknown<'); expect(p.body).toContain('>just now<');
    });
  });

  describe('sign-in', () => {
    const begin = async () => { const b = new Browser(app); const to = (await b.go('/')).headers.location as string; return { b, to }; };
    it.each<[string, object]>([
      ['signed with another key', { badKey: true }], ['ID token for another client', { idAud: 'content-portal' }], ['access token for another audience', { accessAud: 'urn:crisper:ledger' }], ['two people', { accessSub: randomUUID() }],
      ['another issuer', { accessIss: 'https://evil.example' }], ['wrong nonce', { nonce: 'x' }], ['no access token', { noAccess: true }], ['expired', { accessSeconds: -60 }], ['over at once (would go in circles)', { accessSeconds: 20 }],
    ])('refused: %s', async (_n, spoil) => {
      const { b, to } = await begin(); one.spoil = spoil;
      const r = await b.go(one.approve(to, person(['admin']))); expect(r.statusCode).toBe(400); expect(r.body).toContain('did not work'); expect(await rows()).toBe(0);
    });
    it('the answer works once, only in the browser that began, only for 15 minutes', async () => {
      const mod = person(['moderator']);
      let { b, to } = await begin(); let back = one.approve(to, mod);
      expect((await new Browser(app).go(back)).statusCode).toBe(400);                       // sent to somebody else
      const other = await begin(); expect((await other.b.go(back)).statusCode).toBe(400);   // somebody who also began one
      expect((await b.go(back)).statusCode).toBe(303); expect((await b.go(back)).statusCode).toBe(400);
      ({ b, to } = await begin()); back = one.approve(to, mod); const real = Date.now; Date.now = () => real() + 16 * 60_000; try { expect((await b.go(back)).statusCode).toBe(400); } finally { Date.now = real; }
      for (const x of ['/callback', '/callback?error=access_denied', '/callback?code=a&code=b&state=c', '/callback?code=x&state=y']) expect((await b.go(x)).statusCode).toBe(400);
    });
    it('Crispr One down: says so, no session, the next try works', async () => {
      one.down = true; const r = await app.inject('/'); expect(r.statusCode).toBe(503); expect(r.body).toContain('Crispr One does not answer');
      one.down = false; expect((await app.inject('/')).statusCode).toBe(303);
    });
    it('two tabs at the same time both work; begun sign-ins leave nothing in the database; a changed cookie is refused', async () => {
      const b = new Browser(app), mod = person(['moderator']), t1 = (await b.go('/')).headers.location as string, t2 = (await b.go('/')).headers.location as string;
      expect(await rows()).toBe(0); expect(b.jar.size).toBe(2);
      expect((await b.go(one.approve(t2, mod))).statusCode).toBe(303); expect((await b.go(one.approve(t1, mod))).statusCode).toBe(303); expect(await rows()).toBe(1); expect((await b.go('/')).statusCode).toBe(200);
      const c = new Browser(app), to = (await c.go('/')).headers.location as string, [k, v] = [...c.jar][0]!; expect(v).not.toContain(new URL(to).searchParams.get('nonce')!);
      c.jar.set(k, v.slice(0, 60) + (v[60] === 'A' ? 'B' : 'A') + v.slice(61)); expect((await c.go(one.approve(to, mod))).statusCode).toBe(400);
    });
  });

  describe('session', () => {
    it('after 30 minutes without use, or 8 hours: a REAL new sign-in; one that Crispr One waved through is refused', async () => {
      for (const sql of [`last_seen_at = now() - interval '31 minutes'`, `expires_at = now() - interval '1 second'`]) {
        const mod = person(['moderator']), b = await signedIn(mod);
        await db.query(`UPDATE sessions SET ${sql}`); for (const a of all()) a.seen = [];
        const r = await b.go('/'); expect(r.statusCode).toBe(303); expect(new URL(r.headers.location as string).searchParams.get('prompt')).toBe('login'); expect(portal.seen).toEqual([]);
        one.spoil = { authTime: Math.floor(Date.now() / 1000) - 3600 };
        expect((await b.go(one.approve(r.headers.location as string, mod))).statusCode).toBe(400);
        one.spoil = {}; const again = await b.go('/'); expect((await b.go(one.approve(again.headers.location as string, mod))).statusCode).toBe(303); expect((await b.go('/')).statusCode).toBe(200);
      }
    });
    it('the token is over: straight through Crispr One, same end of the session; a role that was taken away is gone', async () => {
      const mod = person(['moderator']), b = await signedIn(mod);
      await db.query(`UPDATE sessions SET access_expires_at = now(), expires_at = now() + interval '1 hour'`);
      const r = await b.go('/'); expect(new URL(r.headers.location as string).searchParams.get('prompt')).toBeNull();
      expect((await b.go(one.approve(r.headers.location as string, mod))).statusCode).toBe(303);
      const s = (await db.query(`SELECT extract(epoch FROM expires_at - now())::int AS left FROM sessions`)).rows; expect(s).toHaveLength(1); expect(s[0].left).toBeLessThanOrEqual(3600);
      await db.query('UPDATE sessions SET access_expires_at = now()'); mod.roles = ['student'];
      const r2 = await b.go('/'); expect((await b.go(one.approve(r2.headers.location as string, mod))).statusCode).toBe(404); expect(await rows()).toBe(0);
    });
    it('sign out: needs the hidden word of the page, ends it here and at Crispr One', async () => {
      const b = await signedIn(person(['moderator'])), csrf = /name="csrf" value="([^"]+)"/.exec((await b.go('/')).body)![1]!;
      const stolen = new Map(b.jar);
      expect((await b.go('/logout')).statusCode).toBe(404);
      for (const body of ['x=1', 'csrf=wrong']) expect((await b.go('/logout', { method: 'POST', body })).statusCode).toBe(403);
      expect(await rows()).toBe(1);
      const r = await b.go('/logout', { method: 'POST', body: `csrf=${csrf}` }); expect(r.statusCode).toBe(303); expect(r.headers.location).toContain(`${one.url}/oidc/session/end?id_token_hint=`);
      expect(await rows()).toBe(0); b.jar = stolen; expect((await b.go('/')).statusCode).toBe(303);
    });
    it('two copies: what one knows the other knows; another SESSION_SECRET opens nothing', async () => {
      const second = start(), third = start({ SESSION_SECRET: 'y'.repeat(40) }), b = await signedIn(person(['moderator']));
      b.app = second; expect((await b.go('/')).statusCode).toBe(200);
      b.app = third; expect((await b.go('/')).statusCode).toBe(303);
      const c = new Browser(app); const to = await c.go('/'); c.app = second; expect((await c.go(one.approve(to.headers.location as string, person(['admin'])))).statusCode).toBe(303);
      await second.close(); await third.close();
    });
    it('the database holds no cookie, no token and no name that can be read; a row cannot be opened as another one', async () => {
      const b = await signedIn({ ...person(['admin']), name: 'Readable Name' }); await b.go('/');
      const all = JSON.stringify((await db.query('SELECT *, encode(sealed, \'escape\') AS raw FROM sessions')).rows);
      for (const x of [[...b.jar.values()][0]!, 'eyJ', 'Readable', 'secret@example']) expect(all).not.toContain(x);
      const s = sealer('x'.repeat(40)), t = s.seal({ a: 1 }, 'row1'); expect(s.open(t, 'row1')).toEqual({ a: 1 }); expect(s.open(t, 'row2')).toBeUndefined(); t[30]! ^= 1; expect(s.open(t, 'row1')).toBeUndefined();
    });
    it('the app\'s own database role can work with it and cannot change tables', async () => {
      const pgm = await import('pg'), p = new pgm.default.Pool({ connectionString: DB!.replace('postgres:test@', 'staff_app:test@') });
      const a = buildApp(settings(env), p, { log: false }), b = await signedIn(person(['moderator']), a); expect((await b.go('/')).statusCode).toBe(200);
      await expect(p.query('DROP TABLE sessions')).rejects.toThrow(/owner/); await expect(p.query('CREATE TABLE x (a int)')).rejects.toThrow(/denied/); await a.close(); await p.end();
    });
  });

  describe('around it', () => {
    it('headers: no script at all, no frame, no cache; the cookie is closed to scripts and, at a real address, tied to https', async () => {
      const r = await (await signedIn(person(['moderator']))).go('/');
      expect(r.headers['content-security-policy']).toMatch(/default-src 'none'.*frame-ancestors 'none'/); expect(r.headers['content-security-policy']).not.toContain('script'); expect(r.body).not.toMatch(/<script|style=|http-equiv/);
      expect(r.headers).toMatchObject({ 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer' });
      const real = start({ ENV_NAME: 'prod', PUBLIC_URL: 'https://staff.example', OIDC_ISSUER: 'https://one.example', IDENTITY_URL: one.url });
      one.url = 'https://one.example';
      const c = String((await real.inject('/')).headers['set-cookie']); one.url = env.OIDC_ISSUER!;
      expect(c).toMatch(/^__Host-staff-flow-[\w-]{12}=.*Path=\/; HttpOnly; SameSite=Lax; Secure/); await real.close();
    });
    it('/readyz and /metrics answer inside, never through the gate; /healthz always', async () => {
      const g = { 'x-forwarded-for': '192.0.2.10' };
      for (const x of ['/readyz', '/metrics']) { expect((await app.inject(x)).statusCode).toBe(200); expect((await app.inject({ url: x, headers: g })).statusCode).toBe(404); }
      expect((await app.inject({ url: '/healthz', headers: g })).statusCode).toBe(200);
      const bad = buildApp(settings(env), { query: async () => { throw new Error('down'); } } as unknown as pg.Pool, { log: false }); expect((await bad.inject('/readyz')).statusCode).toBe(503); expect((await bad.inject({ url: '/', headers: { cookie: 'staff=x' } })).statusCode).toBe(500); await bad.close();
    });
    it('the log has no token, no sign-in code, no name and no e-mail, but the user id and the reason why an app is missing', async () => {
      const who = { ...person(['moderator']), name: 'Readable Name' }; games.reply = 'nonsense';
      const b = await signedIn(who); await b.go('/'); const text = log.join('');
      expect(text).toContain(who.sub); expect(text).toContain('not JSON'); expect(text).not.toMatch(/eyJ|code=|Readable|@example/); for (const v of b.jar.values()) expect(text).not.toContain(v);
      const line = JSON.parse(log.find((l) => l.includes('page Waiting'))!); expect(line).toMatchObject({ level: 'info', service: 'staff-hub', sub: who.sub }); expect(line.ts).toBeTruthy(); expect(line.request_id).toBeTruthy();
    });
  });
});

describe('settings', () => {
  const real = { ENV_NAME: 'prod', PUBLIC_URL: 'https://staff.example', OIDC_ISSUER: 'https://one.example', IDENTITY_URL: 'http://10.0.0.1:18080', APPS: '[{"id":"a","name":"A","url":"https://a.example","api":"http://10.0.0.2:1"}]' };
  it('a complete one starts', () => { expect(settings(real).production).toBe(true); });
  it.each([
    ['stand-in login', { OIDC_ISSUER: 'http://oidc.localhost:8181/crisper' }], ['http address', { PUBLIC_URL: 'http://staff.example' }], ['ENV_NAME forgotten', { ENV_NAME: '' }], ['ENV_NAME dev at a real address', { ENV_NAME: 'dev' }],
    ['no way to Crispr One', { IDENTITY_URL: '' }], ['no apps', { APPS: '' }], ['an app over http', { APPS: real.APPS.replace('https://a', 'http://a') }], ['broken APPS', { APPS: '{' }], ['an app twice', { APPS: `[${real.APPS.slice(1, -1)},${real.APPS.slice(1, -1)}]` }],
    ['an app address with a path', { APPS: real.APPS.replace('a.example', 'a.example/x') }], ['a script as address', { APPS: real.APPS.replace('https://a.example', 'javascript:x') }], ['short secret', { SESSION_SECRET: 'x' }],
    ['a longer session than allowed', { SESSION_HOURS: '24' }], ['a longer pause than allowed', { IDLE_MINUTES: '60' }], ['apps may take too long', { APP_TIMEOUT_MS: '9000' }],
  ])('refused: %s', (_n, x) => { expect(() => settings({ ...real, ...x })).toThrow(); });
});
