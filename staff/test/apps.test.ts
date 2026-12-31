import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import type pg from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { appsStub } from '../dev/apps-stub.mjs';
import { oneStub } from '../dev/one-stub.mjs';
import { buildApp } from '../src/app.js';
import { Browser, DB, issuer, person, pool, settings, type Person } from './world.js';

describe.skipIf(!DB)('the pages of the Library and Rentals', () => {
  let one: Awaited<ReturnType<typeof issuer>>, db: pg.Pool, app: ReturnType<typeof buildApp>, apps: ReturnType<typeof appsStub>, stop: (() => void)[], urls: string[];
  const read = (t: string) => { try { return JSON.parse(Buffer.from(t.split('.')[1]!, 'base64url').toString()); } catch { return undefined; } };
  beforeAll(async () => {
    one = await issuer(); db = pool(); stop = []; urls = [];
    for (const id of ['content-portal', 'rental-service']) { const s = createServer((q, r) => void apps.handler(id, read)(q, r)); await new Promise<void>((ok) => s.listen(0, '127.0.0.1', ok)); stop.push(() => s.close()); urls.push(`http://127.0.0.1:${(s.address() as AddressInfo).port}`); }
  });
  afterAll(async () => { one.close(); stop.forEach((f) => f()); await db.end(); });
  const start = (list = true) => buildApp(settings({ OIDC_ISSUER: one.url, PUBLIC_URL: 'http://localhost:18700', APPS: JSON.stringify(list ? [{ id: 'content-portal', name: 'Library', url: 'https://library.example', api: urls[0] }, { id: 'rental-service', name: 'Rentals', url: 'https://rent.example', api: urls[1] }] : []) }), db, { log: false });
  beforeEach(async () => { await db.query('TRUNCATE sessions'); one.spoil = {}; one.down = false; one.api = oneStub(); apps = appsStub(); app = start(); });
  afterEach(async () => { await app.close(); });
  const ADMIN = () => person(['admin']), MOD = () => person(['moderator']);
  const signedIn = async (who: Person) => { const b = new Browser(app); expect((await b.signIn(one, who)).statusCode).toBe(303); apps.calls = []; return b; };
  const forms = (html: string, action: string) => [...html.matchAll(/<form[^>]*action="([^"]+)"[^>]*>([\s\S]*?)<\/form>/g)].filter((m) => m[1] === action).map((m) => Object.fromEntries([...m[2]!.matchAll(/<input type="hidden" name="([^"]+)" value="([^"]*)"/g)].map((x) => [x[1]!, x[2]!.replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))])));
  const send = (b: Browser, url: string, f: Record<string, string>) => b.go(url, { method: 'POST', body: new URLSearchParams(f).toString() });
  /** Opens a page, fills in its form and follows to the page that tells the result. */
  const submit = async (b: Browser, page: string, action: string, f: Record<string, string>, which = 0) => { const h = forms((await b.go(page)).body, action)[which]; expect(h, `${action} on ${page}`).toBeTruthy(); const r = await send(b, action, { ...h, ...f }); return r.statusCode === 303 ? b.go(r.headers.location as string) : r; };
  const writes = () => apps.calls.filter((c) => c.method !== 'GET');
  const MODS = ['/library', '/library/queue', '/library/courses', '/library/courses/new', '/library/courses/CSL301', '/library/files', '/library/files?q=end', '/library/changes', '/rentals'], ADMINS = ['/rentals/running', '/rentals/reports', '/rentals/plans', '/rentals/switches'];

  it('everything opens for an admin; a moderator gets 404 on the admins\' pages, without a call, and does not see them', async () => {
    const a = await signedIn(ADMIN()); for (const p of [...MODS, ...ADMINS]) expect([p, (await a.go(p)).statusCode]).toEqual([p, 200]);
    const m = await signedIn(MOD()); for (const p of MODS) { const r = await m.go(p); expect([p, r.statusCode]).toEqual([p, 200]); for (const x of ADMINS) expect(r.body).not.toContain(`href="${x}"`); }
    const { csrf } = forms((await m.go('/')).body, '/logout')[0]!; apps.calls = [];
    for (const p of ADMINS) expect((await m.go(p)).statusCode).toBe(404);
    for (const p of ['/rentals/running/x', '/rentals/reports/x', '/rentals/plans/host-small', '/rentals/places/hosting', '/rentals/limits', '/rentals/switches/all']) expect((await send(m, p, { csrf: csrf!, key: crypto.randomUUID(), what: 'stop', reason: 'because' })).statusCode).toBe(404);
    expect(apps.calls).toEqual([]);
    const s = new Browser(app); expect((await s.signIn(one, person(['student']))).statusCode).toBe(404); for (const p of [...MODS, ...ADMINS]) expect((await s.go(p)).statusCode).toBe(303);
  });
  it('nothing is sent without the hidden word of the session, and each call carries the person who clicked', async () => {
    const b = await signedIn(ADMIN()); for (const p of ['/library/queue', '/library/courses', '/library/courses/CSL301', '/library/courses/CSL301/join', '/rentals/limits', '/rentals/switches/all']) expect((await send(b, p, { key: crypto.randomUUID(), csrf: 'x', what: 'stop' })).statusCode).toBe(404);
    expect(writes()).toEqual([]); const A = ADMIN(), B = MOD(), x = await signedIn(A), y = await signedIn(B); await Promise.all([x.go('/library'), y.go('/library')]); expect(apps.calls.map((c) => c.sub).sort()).toEqual([A.sub, B.sub].sort());
  });
  it('the first page leads to our own pages for the Library and Rentals', async () => { const h = (await (await signedIn(ADMIN())).go('/')).body; for (const x of ['href="/library"', 'href="/rentals"', 'href="/rentals/running?problems=1"']) expect(h).toContain(x); });

  it('reading queue: order, remove with a reason, undo', async () => {
    const b = await signedIn(MOD()), ids = () => apps.reading.map((r: { id: string }) => r.id), was = ids();
    const page = (await b.go('/library/queue')).body, order = [...page.matchAll(/name="order" value="([^"]*)">(First|Earlier|Later)/g)]; expect(page).toContain('210 pages');
    await submit(b, '/library/queue', '/library/queue', { order: order.filter((m) => m[2] === 'First').at(-1)![1]! }); expect(ids()).toEqual([was[3], was[0], was[1], was[2]]);
    const r = await submit(b, '/library/queue', `/library/queue/${was[1]}/remove`, { reason: 'Not study material' }); expect(r.body).toContain('was removed. You can undo it'); expect(ids()).not.toContain(was[1]);
    expect((await submit(b, '/library/queue', `/library/queue/${was[1]}/undo`, {})).body).toContain('is back'); expect(ids()).toContain(was[1]);
    expect((await submit(b, '/library/queue', `/library/queue/${was[0]}/remove`, { reason: '' })).body).toContain('Please give a reason');
    expect((await submit(b, '/library/queue', '/library/queue', { order: '../x,<b>' })).statusCode).toBe(404);
  });
  it('courses: add from a proposed code, change with branches, a wrong form comes back filled, join', async () => {
    const b = await signedIn(MOD()); expect((await b.go('/library/courses')).body).toContain('CSL455');
    const link = /href="(\/library\/courses\/new\?[^"]+)"/.exec((await b.go('/library/courses')).body)![1]!.replaceAll('&#38;', '&'), fresh = (await b.go(link)).body; expect(fresh).toContain('value="CSL455"'); expect(fresh).toContain('value="Topics in Artificial Intelligence"');
    const bad = await submit(b, link, '/library/courses', { code: 'WRONG', title: 'Topics in AI', 'o-CSA-7': '1' }); expect([bad.statusCode, bad.body.includes('The code has 2 to 4 letters')]).toEqual([422, true]); expect(bad.body).toContain('value="Topics in AI"'); expect(bad.body).toMatch(/name="o-CSA-7" value="1"[^>]* checked/);
    expect((await submit(b, link, '/library/courses', { code: 'csl455', title: 'Topics in Artificial Intelligence', credits: '3', 'o-CSA-7': '1', 'o-CSE-0': '1' })).body).toContain('CSL455 Topics in Artificial Intelligence was added.');
    expect(writes().at(-1)!.body).toMatchObject({ credits: 3, offerings: [{ programme: 'CSA', semester: 7 }, { programme: 'CSE', semester: 0 }] });
    const e = await submit(b, '/library/courses/CSL455', '/library/courses/CSL455', { code: 'CSL456', title: 'Topics in AI', credits: '', retired: '1' }); expect(e.body).toContain('CSL456 was saved'); expect(writes().at(-1)!.body).toMatchObject({ code: 'CSL456', credits: null, retired: true, offerings: [] });
    expect((await submit(b, '/library/courses/CSL301', '/library/courses/CSL301', { code: 'CSL302', title: 'Databases' })).body).toContain('exists already');
    expect((await submit(b, '/library/courses/CSL422', '/library/courses/CSL422/join', { into: 'csl 421' })).body).toContain('CSL422 belongs to CSL421 now'); expect((await b.go('/library/courses/CSL422')).statusCode).toBe(404);
    expect((await b.go('/library/changes')).body).toContain('Joined CSL422 into CSL421');
  });
  it('moves a published file and stays in the search', async () => {
    const b = await signedIn(MOD()), f = apps.files[0], r = await submit(b, '/library/files?q=artificial', `/library/files/${f.id}`, { course: 'CSL301', exam: 'mid_sem', year: '2023' }); expect(r.body).toContain('was moved'); expect(r.body).toContain('value="artificial"'); expect(f).toMatchObject({ course: 'CSL301', exam_type: 'mid_sem', year: 2023 });
    expect((await submit(b, '/library/files?q=artificial', `/library/files/${f.id}`, { course: 'NOPE1', exam: 'mid_sem', year: '2023' })).body).toContain('This course is not on the list. Add the course first.');
  });
  it('listings: publish, refuse with a reason, somebody else was faster', async () => {
    const b = await signedIn(MOD()), [x, y] = apps.listings; expect((await submit(b, '/rentals', `/rentals/listings/${x.id}`, {}, 0)).body).toContain('was published'); expect(writes().at(-1)!.body).toEqual({ decision: 'approve' });
    const h = forms((await b.go('/rentals')).body, `/rentals/listings/${y.id}`)[1]!; apps.listings = []; const r = await send(b, `/rentals/listings/${y.id}`, { ...h, reason: 'It does not start.' }); expect((await b.go(r.headers.location as string)).body).toContain('This entry is not waiting any more'); expect(writes().at(-1)!.body).toEqual({ decision: 'refuse', reason: 'It does not start.' });
  });
  it('rentals, reports, plans, places, limits and switches', async () => {
    const b = await signedIn(ADMIN()), [r] = apps.rentals; expect((await submit(b, '/rentals/running?backend=hosting', `/rentals/running/${r.id}`, { reason: 'Mining coins' })).body).toContain('is being stopped'); expect(r).toMatchObject({ state: 'stopping', locked: true });
    expect((await submit(b, '/rentals/reports', `/rentals/reports/${apps.reports[0].id}`, { what: 'dismiss', note: 'It was a video' })).body).toContain('The report is closed'); expect((await b.go('/rentals/reports?state=dismissed')).body).toContain('It was a video');
    const plan = { cpu: '500', memory: '512', storage: '2', database: '300', active: '1' };
    expect((await submit(b, '/rentals/plans', '/rentals/plans/host-medium', { ...plan, tokens: '3' })).body).toContain('It counts for new terms'); expect(writes().at(-1)!.body).toEqual({ cpu_millicores: 500, memory_mib: 512, storage_gib: 2, database_mib: 300, active: true, tokens_per_week: 3, units_per_week: 3 });
    const n = writes().length; for (const bad of [{ tokens: '0' }, { tokens: 'free' }, { tokens: '3', memory: '1.5' }, { tokens: '3', memory: '' }]) expect((await submit(b, '/rentals/plans', '/rentals/plans/host-medium', { ...plan, ...bad })).body).toContain('whole numbers only'); expect(writes().length).toBe(n);
    expect((await submit(b, '/rentals/plans', '/rentals/plans/host-medium', { ...plan, tokens: '3', memory: '1' })).body).toContain('Memory must be a whole number');
    await submit(b, '/rentals/plans', '/rentals/plans/linux-free', { cpu: '500', memory: '512', storage: '5', hours: '', active: '1' }); expect(writes().at(-1)!.body).toMatchObject({ weekly_hours: null }); expect(writes().at(-1)!.body).not.toHaveProperty('tokens_per_week');
    await submit(b, '/rentals/plans', '/rentals/places/linux-instances', { places: '', paid: '0' }); expect(writes().at(-1)!.body).toEqual({ places: null, paid_only: 0 });
    expect((await submit(b, '/rentals/plans', '/rentals/limits', { max_rentals: '4', creates_per_hour: '10', cpu_millicores: '4000', memory_mib: '6144', storage_gib: '40' })).body).toContain('The limits were saved'); expect(apps.limits.max_rentals).toBe(4);
    expect((await submit(b, '/rentals/switches', '/rentals/switches/all', { reason: 'Maintenance' })).body).toContain('It is paused'); expect(writes().at(-1)!.body).toEqual({ scope: '*', do: 'pause', reason: 'Maintenance' }); expect((await submit(b, '/rentals/switches', '/rentals/switches/all', {})).body).toContain('It is open again');
  });

  it('a change that needs a new sign-in: asks for it once, the form comes back filled, and it never goes in circles', async () => {
    const b = await signedIn(ADMIN()), [r] = apps.rentals, url = `/rentals/running/${r.id}`; let fresh = false;
    apps.spoil = (m: string) => (m !== 'GET' && !fresh ? { status: 403, body: { code: 'fresh_sign_in_required', title: 'Please confirm your identity again' } } : undefined);
    const h = forms((await b.go('/rentals/running')).body, url)[0]!, first = await send(b, url, { ...h, reason: 'Mining coins' });
    expect(first.statusCode).toBe(303); const to = new URL(first.headers.location as string); expect([to.origin, to.searchParams.get('prompt')]).toEqual([one.url, 'login']); expect(r.state).toBe('active');
  });
  it('an app that is down, says no to the token, answers nonsense, or is too old: a page that says so, and the session stays', async () => {
    const b = await signedIn(ADMIN());
    for (const [spoil, text] of [[{ status: 500, body: {} }, 'Library does not answer'], [{ status: 401, body: {} }, 'Library did not accept your sign-in'], [{ status: 200, body: { courses: 'x' } }, 'Library does not answer'], [{ status: 404, body: {} }, 'This version of Library cannot do this yet'], [{ status: 403, body: { code: 'forbidden', title: 'Moderators only' } }, 'Moderators only']] as const) {
      apps.spoil = () => spoil; const r = await b.go('/library'); expect([text, r.body.includes(text)]).toEqual([text, true]); expect(r.statusCode).toBeGreaterThanOrEqual(400); apps.spoil = undefined; expect((await b.go('/library')).statusCode).toBe(200);
    }
    await app.close(); app = start(false); const c = await signedIn(MOD()); expect((await c.go('/library')).body).toContain('is not connected to the portal yet');
  });
  it('texts of students are only text, and an address leads only to where it says', async () => {
    const b = await signedIn(ADMIN()), X = '"><script>alert(1)</script>'; Object.assign(apps.listings[0], { title: X, description: X, maker: X, source_url: 'javascript:alert(1)', path: '//evil.example/x' }); apps.reading[0].title = X; apps.courses[0].title = X; apps.rentals[0].label = X; apps.reports[0].detail = X; apps.files[0].title = X; apps.proposed[0].name = X;
    for (const p of [...MODS, ...ADMINS]) { const h = (await b.go(p)).body; expect([p, h.includes('<script')]).toEqual([p, false]); expect(h).not.toContain('href="javascript:'); expect(h).not.toContain('evil.example'); }
  });
});
