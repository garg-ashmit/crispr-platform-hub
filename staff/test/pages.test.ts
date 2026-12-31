import type pg from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { oneStub } from '../dev/one-stub.mjs';
import { buildApp } from '../src/app.js';
import { readTokens } from '../src/routes.js';
import { Browser, DB, issuer, person, pool, settings, type Person } from './world.js';

describe.skipIf(!DB)('pages with the staff API of Crispr One', () => {
  let one: Awaited<ReturnType<typeof issuer>>, db: pg.Pool, app: ReturnType<typeof buildApp>, log: string[];
  beforeAll(async () => { one = await issuer(); db = pool(); });
  afterAll(async () => { one.close(); await db.end(); });
  beforeEach(async () => {
    await db.query('TRUNCATE sessions'); log = []; one.spoil = {}; one.down = false; one.api = oneStub();
    app = buildApp(settings({ OIDC_ISSUER: one.url, PUBLIC_URL: 'http://localhost:18700', CREATED_BY: 'A <b>', REPO_URL: 'https://github.com/x/y' }), db, { log: { write: (l) => { log.push(l); } } });
  });
  afterEach(async () => { await app.close(); });

  const ADMIN = () => person(['admin']), MOD = () => person(['moderator']);
  const signedIn = async (who: Person) => { const b = new Browser(app); expect((await b.signIn(one, who)).statusCode).toBe(303); one.api.calls = []; return b; };
  const writes = () => one.api.calls.filter((c) => c.method === 'POST');
  /** The hidden fields of the form with this address. */
  const form = (html: string, action: string, has = '') => {
    const f = [...html.matchAll(/<form[^>]*action="([^"]+)"[^>]*>([\s\S]*?)<\/form>/g)].find((m) => m[1] === action && m[2]!.includes(has)); if (!f) throw new Error(`no form ${action}`);
    return Object.fromEntries([...f[2]!.matchAll(/<input type="hidden" name="([^"]+)" value="([^"]*)"/g)].map((m) => [m[1]!, m[2]!]));
  };
  const send = (b: Browser, url: string, f: Record<string, string>) => b.go(url, { method: 'POST', body: new URLSearchParams(f).toString() });
  const over = () => db.query('UPDATE sessions SET access_expires_at = now()');
  const PAGES = ['/accounts', '/help', '/help/h1', '/help/h1/files/f1'], ADMIN_PAGES = ['/people', '/people?q=rao', '/tokens', '/tokens/check', '/tokens/jobs/x', '/clubs', '/apps'];
  const ADMIN_POSTS = ['/people/u1', '/tokens', '/tokens/apply', '/clubs/c1', '/apps/techpulse'];

  describe('who may what', () => {
    it.each([['student', person(['student'])], ['teacher', person(['teacher'])], ['club', person(['club'])], ['moderator without a second factor', person(['moderator'], null)], ['admin without a second factor', person(['admin'], null)]])('%s: no page, Crispr One is not asked', async (_n, who) => {
      const b = new Browser(app); expect((await b.signIn(one, who)).statusCode).toBe(404); one.api.calls = [];
      for (const p of [...PAGES, ...ADMIN_PAGES]) expect((await b.go(p)).statusCode).toBe(303);
      for (const p of ['/accounts/a1', '/help/h1/reply', ...ADMIN_POSTS]) expect((await send(b, p, { x: '1' })).statusCode).toBe(303);
      expect(one.api.calls).toEqual([]);
    });
    it('docs: for staff only, admins see one part more, the pictures are served', async () => {
      expect((await new Browser(app).go('/docs')).statusCode).toBe(303);
      const m = (await (await signedIn(MOD())).go('/docs')).body, a = (await (await signedIn(person(['admin']))).go('/docs')).body;
      expect(m).toContain('System design'); expect(m).not.toContain('For admins'); expect(a).toContain('For admins');
      for (const x of ['system.svg', 'release.svg']) { const r = await app.inject(`/assets/${x}`); expect([r.statusCode, r.headers['content-type']]).toEqual([200, 'image/svg+xml']); }
    });
    it('moderator: the admins\' pages are 404 like any unknown address, are not in the menu, and Crispr One is not even asked', async () => {
      const b = await signedIn(MOD()), home = (await b.go('/')).body, csrf = form(home, '/logout').csrf!; one.api.calls = [];
      for (const x of ['/people', '/tokens', '/clubs', '/apps']) expect(home).not.toContain(`href="${x}"`);
      const unknown = (await b.go('/nothing')).body;
      for (const p of ADMIN_PAGES) { const r = await b.go(p); expect([p, r.statusCode, r.body]).toEqual([p, 404, unknown]); }
      for (const p of ADMIN_POSTS) expect((await send(b, p, { csrf, key: crypto.randomUUID(), on: 'true', q: 'rao', code: '123456', decision: 'yes' })).statusCode).toBe(404);
      expect(one.api.calls).toEqual([]);
      for (const p of PAGES) expect((await b.go(p)).statusCode).toBe(200);
    });
    it('requests only for admins: a moderator gets 404 and does not see them; an admin does', async () => {
      const m = await signedIn(MOD()); expect((await m.go('/help/h3')).statusCode).toBe(404); expect((await m.go('/help')).body).not.toContain('only an admin should read');
      const a = await signedIn(ADMIN()); expect((await a.go('/help/h3')).body).toContain('Only for admins'); for (const p of ADMIN_PAGES.filter((x) => !/check|jobs/.test(x))) expect((await a.go(p)).statusCode).toBe(200);
    });
    it('Crispr One says the role is gone (403): no page, and the session ends; 401: sign in again', async () => {
      for (const [status, want] of [[403, 404], [401, 401]] as const) {
        const b = await signedIn(MOD()); one.api.spoil = () => ({ status, body: {} });
        expect((await b.go('/accounts')).statusCode).toBe(want); one.api.spoil = undefined;
        const n = await b.go('/accounts'); expect(n.statusCode).toBe(303);
        expect((await db.query('SELECT 1 FROM sessions')).rowCount).toBe(0);
      }
    });
    it('no change without the hidden word of the session', async () => {
      const b = await signedIn(ADMIN()), key = crypto.randomUUID();
      for (const p of ['/accounts/a1', '/help/h1/reply', '/help/h1/status', ...ADMIN_POSTS]) for (const f of [{ key }, { key, csrf: 'x' }]) expect((await send(b, p, { ...f, category: 'club', text: 'x', status: 'done', code: '123456' } as Record<string, string>)).statusCode).toBe(404);
      expect(writes()).toEqual([]);
    });
    it('two people: each call carries the person who clicked', async () => {
      const A = ADMIN(), B = MOD(), a = await signedIn(A), b = await signedIn(B); await Promise.all([a.go('/help'), b.go('/help'), a.go('/clubs')]);
      expect(one.api.calls.map((c) => [c.path, c.sub]).sort()).toEqual([['/v1/staff/clubs/requests', A.sub], ['/v1/staff/help', A.sub], ['/v1/staff/help', B.sub]].sort());
    });
  });

  describe('accounts', () => {
    it('Teacher, Club, Student; a wrong click can be corrected', async () => {
      const b = await signedIn(MOD()), p = (await b.go('/accounts')).body; for (const x of ['>Teacher<', '>Club<', '>Student<', 'Mira Berg']) expect(p).toContain(x);
      expect((await send(b, '/accounts/a1', { ...form(p, '/accounts/a1'), category: 'club' })).headers.location).toBe('/accounts');
      expect(writes()[0]).toMatchObject({ path: '/v1/staff/accounts/a1/category', body: { category: 'club' } });
      const after = (await b.go('/accounts')).body; expect(after).toContain('Mira Berg is now: Club'); expect(after).not.toContain('action="/accounts/a1"'); expect((await b.go('/accounts')).body).not.toContain('is now');
      const d = (await b.go('/accounts?state=decided')).body; expect(d).toContain('Club, decided by');
      expect((await send(b, '/accounts/a1', { ...form(d, '/accounts/a1'), category: 'teacher' })).headers.location).toBe('/accounts?state=decided'); expect(one.api.decided[0]).toMatchObject({ id: 'a1', category: 'teacher' });
      expect((await send(b, '/accounts/a2', { ...form(p, '/accounts/a2'), category: 'admin' })).statusCode).toBe(404);
    });
  });

  describe('help requests', () => {
    it('filter, reply, status', async () => {
      const b = await signedIn(MOD());
      await b.go('/help?status=working&type=bug&app=crisper-one'); expect(one.api.calls.at(-1)!.query).toBe('?status=working&type=bug&app=crisper-one');
      const list = (await b.go('/help?app=staff-hub')).body; for (const x of ['crisper-one', 'content-portal', 'rental-service', 'campus-drop', 'techpulse', 'campus-git', 'other']) expect(list).toContain(`<option value="${x}">`); expect(list).toContain('<option value="staff-hub" selected>'); expect(list).toContain('Nothing here with this filter');
      await b.go('/help?status=evil&type=x&app=%2F'); expect(one.api.calls.at(-1)!.query).toBe('?status=open');
      const p = (await b.go('/help/h1')).body;
      expect((await send(b, '/help/h1/reply', { ...form(p, '/help/h1/reply'), text: 'We look at it.\r\nThank you' })).statusCode).toBe(303); expect(one.api.help[0].replies[0].text).toBe('We look at it.\nThank you');
      expect((await b.go('/help/h1')).body).toContain('Your reply was sent.');
      await send(b, '/help/h1/status', { ...form(p, '/help/h1/status'), status: 'done' }); expect(one.api.help[0].status).toBe('done');
      for (const text of ['  ', 'x'.repeat(2001)]) { const r = await send(b, '/help/h1/reply', { ...form(p, '/help/h1/reply'), text }); expect(r.statusCode).toBe(422); }
      expect(one.api.help[0].replies).toHaveLength(1);
    });
    it('text of a student is text, never HTML', async () => {
      const x = '<img src=x onerror=alert(1)>"\'&'; Object.assign(one.api.help[0], { text: x, app_name: x, from: { ...one.api.help[0].from, real_name: x, display_name: `${x}2` }, replies: [{ at: new Date().toISOString(), by: x, text: x }] }); one.api.help[0].files[0].name = x;
      const b = await signedIn(MOD()); for (const p of ['/help', '/help/h1']) expect((await b.go(p)).body).not.toContain('<img src=x');
    });
    it('files: known pictures are shown, everything else is only saved, nothing can run', async () => {
      const b = await signedIn(MOD()), f = one.api.help[0].files, get = async (type: string, q = '') => { f[0].content_type = type; f[0].content = Buffer.from('<script>'); return b.go(`/help/h1/files/f1${q}`); };
      for (const type of ['image/png', 'video/mp4']) { const r = await get(type); expect(r.headers['content-type']).toBe(type); expect(r.headers['content-disposition']).toMatch(/^inline/); expect((await get(type, '?download=1')).headers).toMatchObject({ 'content-type': 'application/octet-stream' }); }
      for (const type of ['text/html', 'image/svg+xml', 'application/pdf', 'text/plain', 'constructor', 'image/png2']) { const r = await get(type); expect(r.headers['content-type']).toBe('application/octet-stream'); expect(r.headers['content-disposition']).toMatch(/^attachment/); expect(r.headers['content-security-policy']).toBe("default-src 'none'; sandbox"); expect(r.headers['x-content-type-options']).toBe('nosniff'); }
      f[0].name = 'a"\r\nSet-Cookie: x=1/../ü.png'; expect((await get('image/png')).headers['content-disposition']).toMatch(/^inline; filename\*=UTF-8''[\w%.-]+$/);
    });
    it('a file that is not checked yet cannot be opened and has no link', async () => {
      const b = await signedIn(MOD()), p = (await b.go('/help/h1')).body; expect(p).toContain('Not checked for viruses yet'); expect(p).not.toContain('/files/f3');
      const r = await b.go('/help/h1/files/f3'); expect(r.statusCode).toBe(409); expect(r.headers['content-type']).toContain('text/html'); expect(r.body).toContain('still being checked for viruses');
      one.api.help[0].files[2].state = 'refused'; expect((await b.go('/help/h1/files/f3')).statusCode).toBe(404);
    });
  });

  describe('people', () => {
    const open = async () => { const b = await signedIn(ADMIN()), p = (await b.go('/people?q=rao')).body; return { b, p }; };
    it('makes and removes a moderator, only with a code; own account and admins have no button', async () => {
      const { b, p } = await open(); expect(p).toContain('Admins are changed only on the server'); expect(p).not.toContain('action="/people/u6"'); expect(p).toContain('has no authenticator yet');
      const f = form(p, '/people/u1'); expect((await send(b, '/people/u1', { ...f, code: '12345' })).statusCode).toBe(422); expect(writes()).toEqual([]);
      const wrong = await send(b, '/people/u1', { ...f, code: '000000' }); expect(wrong.statusCode).toBe(422); expect(wrong.body).toContain('The code was wrong'); expect(wrong.body).not.toContain('000000'); expect(form(wrong.body, '/people/u1').key).not.toBe(f.key);
      expect((await send(b, '/people/u1', { ...f, code: '123 456' })).headers.location).toBe('/people?q=rao'); expect(writes().at(-1)!.body).toEqual({ on: true, code: '123456' });
      const after = (await b.go('/people?q=rao')).body; expect(after).toContain('Asha Rao is now a moderator'); expect(form(after, '/people/u1').on).toBe('false');
      const used = await send(b, '/people/u1', { ...form(after, '/people/u1'), code: '123456' }); expect(used.body).toContain('used already');
      await send(b, '/people/u1', { ...form(after, '/people/u1'), code: '654321' }); expect(one.api.people[0].role).toBe('student');
      const me = one.api.calls.at(-1)!.sub; one.api.people[0].id = me; expect((await b.go('/people?q=rao')).body).toContain('This is you');
    });
    it('five wrong codes: a pause', async () => {
      const { b, p } = await open(); let r; for (let i = 0; i < 6; i++) r = await send(b, '/people/u1', { ...form(p, '/people/u1'), code: '000000' }); expect(r!.body).toContain('Wait 15 minutes');
    });
  });

  describe('tokens', () => {
    const check = async (b: Browser, more: Record<string, string> = {}) => send(b, '/tokens', { ...form((await b.go('/tokens')).body, '/tokens'), action: 'give', amount: '10', kind: 'year', year: '2025', ...more });
    it('first the check with numbers and names, then reason and code, then the progress', async () => {
      const b = await signedIn(ADMIN()), p = await check(b); expect(p.statusCode).toBe(200); for (const x of ['312 students, 3,120 tokens', 'Asha Rao', 'and 307 more', 'Give 3,120 tokens']) expect(p.body).toContain(x);
      expect(writes().map((c) => c.path)).toEqual(['/v1/staff/tokens/preview']);
      const f = form(p.body, '/tokens/apply'); for (const x of [{ reason: '', code: '123456' }, { reason: 'Contest', code: '' }]) expect((await send(b, '/tokens/apply', { ...f, ...x })).statusCode).toBe(422);
      expect(writes()).toHaveLength(1);
      const r = await send(b, '/tokens/apply', { ...f, reason: 'Contest', code: '123456' }); expect(r.headers.location).toMatch(/^\/tokens\/jobs\//); expect(writes().at(-1)!.body).toMatchObject({ reason: 'Contest', code: '123456' });
      const j = await b.go(r.headers.location as string); expect(j.headers.refresh).toBe('2'); expect(j.body).toContain('of 312 people');
      for (const x of one.api.jobs.values()) x.at = 0; const done = await b.go(r.headers.location as string); expect(done.headers.refresh).toBeUndefined(); expect(done.body).toContain('3,120 tokens booked.');
      expect((await send(b, '/tokens/apply', { ...f, reason: 'Contest', code: '222222' })).headers.location).toBe(r.headers.location);         // the same form once more: the same job
      expect(one.api.jobs.size).toBe(1);
    });
    it('what is confirmed is what was shown: a changed or foreign check is refused', async () => {
      const a = await signedIn(ADMIN()), f = form((await check(a)).body, '/tokens/apply'), good = { reason: 'x', code: '123456' };
      expect((await send(a, '/tokens/apply', { ...f, ...good, sealed: `${f.sealed!.slice(0, 80)}${f.sealed![80] === 'A' ? 'B' : 'A'}${f.sealed!.slice(81)}` })).statusCode).toBe(404);
      const b = await signedIn(ADMIN()), own = form((await b.go('/tokens')).body, '/tokens'); expect((await send(b, '/tokens/apply', { ...own, ...good, sealed: f.sealed! })).statusCode).toBe(404); expect(one.api.jobs.size).toBe(0);
    });
    it('no answer after "confirm": says that nobody knows, and the second try with the SAME form is not booked twice', async () => {
      const b = await signedIn(ADMIN()), f = form((await check(b)).body, '/tokens/apply'); one.api.spoil = (_m, p) => (p.endsWith('/apply') ? 'cut' : undefined);
      const r = await send(b, '/tokens/apply', { ...f, reason: 'x', code: '123456' }); expect(r.body).toContain('we do not know whether it was done'); one.api.spoil = undefined;
      const g = form(r.body, '/tokens/apply'); expect(g.key).toBe(f.key); expect((await send(b, '/tokens/apply', { ...g, reason: 'x', code: '222222' })).statusCode).toBe(303); expect(one.api.jobs.size).toBe(1);
    });
    it('a person who is not there; a check that is too old; a mistake keeps what was typed', async () => {
      const b = await signedIn(ADMIN()); let r = await check(b, { kind: 'person', who: 'nobody1' }); expect(r.body).toContain('has signed in to Crispr One yet'); expect(r.body).toContain('value="nobody1"');
      r = await check(b, { amount: '100' }); expect(r.statusCode).toBe(422); expect(r.body).toContain('from 1 to 99'); expect(r.body).toContain('value="2025"');
      const f = form((await check(b)).body, '/tokens/apply'); one.api.previews.clear(); expect((await send(b, '/tokens/apply', { ...f, reason: 'x', code: '123456' })).headers.location).toBe('/tokens'); expect((await b.go('/tokens')).body).toContain('older than 10 minutes');
    });
  });

  describe('clubs', () => {
    it('yes to tokens needs a code; no needs a text; a machine needs neither', async () => {
      const b = await signedIn(ADMIN()), p = (await b.go('/clubs')).body, yes = form(p, '/clubs/c1', 'value="yes"'), no = form(p, '/clubs/c1', 'value="no"');
      expect((await send(b, '/clubs/c1', yes)).body).toContain('6 digits'); expect((await send(b, '/clubs/c1', no)).body).toContain('tell the club why'); expect(writes()).toEqual([]);
      expect((await send(b, '/clubs/c1', { ...yes, code: '123456', text: '' })).statusCode).toBe(303); expect(writes().at(-1)!.body).toEqual({ decision: 'yes', text: '', code: '123456' });
      expect((await send(b, '/clubs/c2', { ...form(p, '/clubs/c2', 'value="yes"'), text: 'Next week' })).statusCode).toBe(303); expect(writes().at(-1)!.body).toEqual({ decision: 'yes', text: 'Next week' });
      expect((await send(b, '/clubs/c1', { ...no, text: 'x', key: crypto.randomUUID() })).body).toContain('decided this already'); expect((await b.go('/clubs')).body).toContain('No club waits');
    });
  });

  describe('apps', () => {
    it('On and Coming soon, without a code; no address: cannot be switched on', async () => {
      const b = await signedIn(ADMIN()), p = (await b.go('/apps')).body; expect(p).toContain('This changes only the button on the home page. The app keeps running.');
      expect((await send(b, '/apps/techpulse', { ...form(p, '/apps/techpulse'), state: 'on' })).headers.location).toBe('/apps'); expect(writes().at(-1)).toMatchObject({ path: '/v1/staff/apps/techpulse', body: { state: 'on' } }); expect(writes().at(-1)!.key).toBeTruthy();
      expect((await b.go('/apps')).body).toContain('TechPulse is now: On.');
      expect(/action="\/apps\/game-lobbies"[\s\S]*?<\/form>/.exec(p)![0]).toContain('value="on" disabled');
      await send(b, '/apps/game-lobbies', { ...form(p, '/apps/game-lobbies'), state: 'on' }); expect((await b.go('/apps')).body).toContain('has no address in the settings'); expect(one.api.apps.find((a: { id: string }) => a.id === 'game-lobbies').state).toBe('soon');
      const n = writes().length; expect((await send(b, '/apps/techpulse', { ...form(p, '/apps/techpulse'), state: 'off' })).statusCode).toBe(404); expect(writes()).toHaveLength(n);
    });
    it('a Crispr One that does not have it yet: says so', async () => { const b = await signedIn(ADMIN()); one.api.spoil = () => ({ status: 404, body: {} }); const r = await b.go('/apps'); expect(r.statusCode).toBe(502); expect(r.body).toContain('cannot switch apps yet'); });
    it('a name is text, never HTML; nonsense is not shown', async () => { const b = await signedIn(ADMIN()); one.api.apps[0].name = '<img src=x>'; expect((await b.go('/apps')).body).not.toContain('<img src=x'); one.api.apps[0].state = 'off'; expect((await b.go('/apps')).statusCode).toBe(502); });
  });

  describe('why it was not done', () => {
    const say = async (status: number, body: object) => { const b = await signedIn(ADMIN()), p = (await b.go('/people?q=rao')).body; one.api.spoil = (m) => (m === 'POST' ? { status, body } : undefined); const f = form(p, '/people/u1'), r = await send(b, '/people/u1', { ...f, code: '123456' }); return { text: /role="alert"><p>(.*?)<\/p>/.exec(r.body)![1]!, sameKey: form(r.body, '/people/u1').key === f.key }; };
    it.each([[409, 'file_not_ready', 'still being checked for viruses'], [409, 'staff_account', 'moderator or an admin'], [422, 'no_people', 'Nobody belongs'], [429, 'rate_limited', 'Too many requests'], [400, 'idempotency_key_required', 'not complete'], [422, 'idempotency_conflict', 'sent before'], [404, 'not_found', 'not exist'], [409, 'club_no_earn', 'Clubs do not earn'], [409, 'no_address', 'no address']])('%i %s: plain words of our own', async (status, code, text) => { const r = await say(status, { code, detail: 'Internal words' }); expect(r.text).toContain(text); expect(r.text).not.toContain('Internal'); });
    it('503 unavailable is a clear no, any other 5xx is not', async () => { const r = await say(503, { code: 'unavailable' }); expect(r.text).toContain('Nothing was changed'); expect(r.sameKey).toBe(false); const u = await say(503, {}); expect(u.text).toContain('we do not know'); expect(u.sameKey).toBe(true); });
    it('what is wrong with a request, and a code we do not know: the words of Crispr One; without words, a sentence', async () => {
      for (const code of ['invalid_request', 'brand_new', 'constructor']) expect((await say(422, { code, detail: 'The amount is too high.' })).text).toBe('The amount is too high.');
      expect((await say(404, { code: 'brand_new', detail: 'Gone.' })).text).toBe('Gone.'); expect((await say(422, { code: 'invalid_request' })).text).toContain('Something in the form'); expect((await say(409, {})).text).toContain('gave no reason');
    });
  });

  describe('the token is over in the middle', () => {
    it('a page: through Crispr One and back to the same page', async () => {
      const who = MOD(), b = await signedIn(who); await over(); const r = await b.go('/help?status=done'); expect((await b.go(one.approve(r.headers.location as string, who))).headers.location).toBe('/help?status=done');
    });
    it('typed text is not lost, nothing is sent by itself, the code is never kept, the database cannot be read', async () => {
      const who = ADMIN(), b = await signedIn(who), f = form((await b.go('/help/h1')).body, '/help/h1/reply'); await over();
      const r = await send(b, '/help/h1/reply', { ...f, text: 'A long reply', code: '987654' }); expect(r.statusCode).toBe(303); expect(writes()).toEqual([]);
      const raw = JSON.stringify((await db.query(`SELECT encode(draft, 'escape') AS d FROM sessions`)).rows); expect(raw).not.toContain('long reply'); expect(raw).not.toContain('null');
      expect((await b.go(one.approve(r.headers.location as string, who))).headers.location).toBe('/help/h1');
      const p = (await b.go('/help/h1')).body; expect(p).toContain('Nothing was sent yet'); expect(p).toContain('>A long reply</textarea>'); expect(p).not.toContain('987654'); expect(writes()).toEqual([]);
      expect((await b.go('/help/h1')).body).not.toContain('A long reply'); expect((await db.query('SELECT 1 FROM sessions WHERE draft IS NOT NULL')).rowCount).toBe(0);
    });
    it('the check of tokens comes back too; another person who signs in does not get it', async () => {
      const who = ADMIN(), b = await signedIn(who), start = async () => { const t = form((await b.go('/tokens')).body, '/tokens'); const p = await send(b, '/tokens', { ...t, action: 'give', amount: '10', kind: 'year', year: '2025' }); await over(); return (await send(b, '/tokens/apply', { ...form(p.body, '/tokens/apply'), reason: 'Contest', code: '123456' })).headers.location as string; };
      expect((await b.go(one.approve(await start(), who))).headers.location).toBe('/tokens/check'); const p = (await b.go('/tokens/check')).body; expect(p).toContain('3,120 tokens'); expect(p).toContain('value="Contest"'); expect(p).not.toContain('123456');
      await b.go(one.approve(await start(), ADMIN())); expect((await b.go('/tokens/check')).headers.location).toBe('/tokens'); expect(one.api.jobs.size).toBe(0);
    });
    it('after the session ended nothing is kept and nothing is done', async () => {
      const b = await signedIn(ADMIN()), f = form((await b.go('/accounts')).body, '/accounts/a1'); await db.query(`UPDATE sessions SET last_seen_at = now() - interval '31 minutes'`);
      expect(new URL((await send(b, '/accounts/a1', { ...f, category: 'club' })).headers.location as string).searchParams.get('prompt')).toBe('login'); expect(writes()).toEqual([]);
    });
  });

  describe('Crispr One does not answer or answers nonsense', () => {
    it.each<[string, any]>([['500', { status: 500, body: {} }], ['no JSON', { status: 200, body: '<html>' }], ['no list', { status: 200, body: { items: {} } }], ['an item without an id', { status: 200, body: { items: [{ email: 'x' }], next_cursor: null } }], ['an id that is a path', { status: 200, body: { items: [{ id: '../x', email: 'x' }], next_cursor: null } }], ['closes', 'cut']])('%s: the page says so', async (_n, a) => {
      const b = await signedIn(ADMIN()); one.api.spoil = () => a;
      for (const p of ['/accounts', '/help', '/help/h1', '/people?q=rao', '/clubs', '/apps', '/tokens/jobs/x']) { const r = await b.go(p); expect([p, r.statusCode]).toEqual([p, 502]); expect(r.body).toContain('Crispr One does not answer'); expect(r.body).toContain('href="/help"'); }
    });
    it('the first page still opens and says that Crispr One is not reachable', async () => { const b = await signedIn(MOD()); one.api.spoil = () => 'hang'; const t = Date.now(), r = await b.go('/'); expect(r.statusCode).toBe(200); expect(Date.now() - t).toBeLessThan(3000); expect(r.body).toContain('Crispr One is not reachable'); });
    it('its own words are shown as text', async () => { const b = await signedIn(ADMIN()), p = (await b.go('/people?q=rao')).body; one.api.spoil = (m) => (m === 'POST' ? { status: 409, body: { code: 'new_rule', detail: '<b>Not today</b>' } } : undefined); expect((await send(b, '/people/u1', { ...form(p, '/people/u1'), code: '123456' })).body).toContain('&#60;b&#62;Not today'); });
  });

  it('the log has no code, no text, no name, no search word; it has who and what', async () => {
    const who = { ...ADMIN(), name: 'Readable Name' }, b = await signedIn(who), p = (await b.go('/people?q=secretword')).body; void p; const q = (await b.go('/people?q=rao')).body;
    await send(b, '/people/u1', { ...form(q, '/people/u1'), code: '135790' }); await send(b, '/help/h1/reply', { ...form((await b.go('/help/h1')).body, '/help/h1/reply'), text: 'private words' });
    const text = log.join(''); expect(text).not.toMatch(/135790|private words|Readable|secretword|Asha|@example|eyJ/); expect(log.map((l) => JSON.parse(l)).find((l) => l.what === 'moderator')).toMatchObject({ sub: who.sub, id: 'u1' });
  });
  it('footer from the settings, as text', async () => { const r = (await (await signedIn(MOD())).go('/')).body; expect(r).toContain('Created by A &#60;b&#62;'); expect(r).toContain('href="https://github.com/x/y"'); expect(() => settings({ OIDC_ISSUER: one.url, REPO_URL: 'javascript:x' })).toThrow(); expect(() => settings({ OIDC_ISSUER: one.url, APPS: '[{"id":"crisper-one","name":"A","url":"https://a.example","api":"http://10.0.0.2:1"}]' })).toThrow(); });
});

describe('who gets tokens', () => {
  const base = { action: 'give', amount: '5' };
  it.each<[Record<string, string>, object]>([
    [{ kind: 'person', who: ' BT25CSE063 ' }, { kind: 'person', who: 'bt25cse063' }], [{ kind: 'person', who: 'robotics@example.test' }, { kind: 'person', who: 'robotics@example.test' }], [{ kind: 'everyone' }, { kind: 'everyone', include: [] }], [{ kind: 'everyone', club: '1', staff: '1' }, { kind: 'everyone', include: ['club', 'staff'] }],
    [{ kind: 'year', year: '2025', branch: 'left over' }, { kind: 'year', year: 2025 }], [{ kind: 'branch', branch: 'CSE', program: 'bt' }, { kind: 'branch', branch: 'cse', program: 'bt' }], [{ kind: 'year_branch', year: '2025', branch: 'cse' }, { kind: 'year_branch', year: 2025, branch: 'cse' }],
    [{ kind: 'range', program: 'bt', year: '2025', branch: 'cse', from: '001', to: '120' }, { kind: 'range', program: 'bt', year: 2025, branch: 'cse', from: 1, to: 120 }],
  ])('%j', (f, target) => { expect(readTokens({ ...base, ...f })).toEqual({ action: 'give', amount: 5, target }); });
  it.each<Record<string, string>>([{ kind: 'x' }, {}, { kind: 'person', who: '' }, { kind: 'person', who: 'a b c' }, { kind: 'year', year: '25' }, { kind: 'year', year: '2025', program: 'b1' }, { kind: 'branch', branch: '' }, { kind: 'range', year: '2025', branch: 'cse', from: '1', to: '2' }, { kind: 'range', program: 'bt', year: '2025', branch: 'cse', from: '9', to: '2' },
    ...['0', '100', '1.5', '-1', '1e1', '', '٣'].map((amount) => ({ kind: 'everyone', amount })), { kind: 'everyone', action: 'burn' }])('refused: %j', (f) => { expect(typeof readTokens({ ...base, ...f })).toBe('string'); });
  it('freeze has no amount', () => { expect(readTokens({ action: 'freeze', amount: '7', kind: 'everyone' })).toEqual({ action: 'freeze', target: { kind: 'everyone', include: [] } }); });
});
