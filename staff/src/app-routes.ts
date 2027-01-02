import type { FastifyReply } from 'fastify';
import { BAHN, authbahnPage, blockedPage, changesPage, coursePage, coursesPage, filesPage, listingsPage, plansPage, reportsPage, runningPage, switchesPage, type Extra } from './app-pages.js';
import { AuthbahnSide, LibrarySide, RentalSide } from './apps.js';
import type { Config, StaffApp } from './config.js';
import { OneError, isId, query } from './one.js';
import { troublePage, type Fields, type Note } from './pages.js';
import type { Ctx, Post } from './routes.js';

export interface Kit {
  c: Config; html(reply: FastifyReply, status: number, page: string): FastifyReply; notFound(reply: FastifyReply): FastifyReply;
  page(path: string, admin: boolean, at: string, f: (x: Ctx) => Promise<unknown>, o?: { file?: boolean }): unknown;
  change(path: string, admin: boolean, what: string, draft: (id: string, f: Fields) => string, f: (x: Post) => Promise<unknown>): unknown;
  /** our words for a clear no; throws what is none */
  no(e: unknown): Note;
}
const FRESH: Note = { text: 'Your sign-in is new now. Nothing was changed yet: please look at it and send it again.', bad: true };
const whole = (v: string | undefined) => (/^\d{1,6}$/.test((v ?? '').trim()) ? Number(v) : undefined);

/** The Library and Rentals. Their decisions are made on these pages, but the two apps check every one of them again. */
export function appPages(k: Kit): void {
  const { c, html, page, change } = k, find = (id: string) => c.apps.find((a) => a.id === id);
  const missing = (x: Ctx, name: string) => html(x.reply, 503, troublePage(c, x.staff, '/', `${name} is not connected to the portal yet.`));
  const extra = (x: Ctx): Extra => ({ ...(x.draft ? { draft: x.draft, note: FRESH } : x.note ? { note: x.note } : {}) });
  const with_ = <S, X extends Ctx>(id: string, name: string, make: (a: StaffApp, x: X) => S, f: (x: X, side: S) => Promise<unknown>) => async (x: X) => { const a = find(id); if (!a) return missing(x, name);
    try { return await f(x, make(a, x)); } catch (e) { throw e instanceof OneError && !e.app ? new OneError(e.status, e.code, e.detail, a.name) : e; }          // a strange answer belongs to the app that gave it
  };
  const lib = <X extends Ctx>(f: (x: X, l: LibrarySide) => Promise<unknown>) => with_<LibrarySide, X>('content-portal', 'The Library', (a, x) => new LibrarySide(a, x.staff.accessToken, x.req.id), f);
  const rent = <X extends Ctx>(f: (x: X, r: RentalSide) => Promise<unknown>) => with_<RentalSide, X>('rental-service', 'Rentals', (a, x) => new RentalSide(a, x.staff.accessToken, x.req.id), f);
  /** Do it, then say it on the page. */
  const done = async (x: Post, to: string, work: () => Promise<unknown>, text: string | ((r: unknown) => string)) => { let r: unknown; try { r = await work(); } catch (e) { return x.say(k.no(e), to); } return x.say({ text: typeof text === 'string' ? text : text(r) }, to); };
  const name = (x: Post, other: string) => x.f.name?.slice(0, 120) || other;

  // ------------------------------------------------------------------------------------------------------------ Library
  page('/library', false, '/library', async (x) => x.reply.redirect('/moderate', 303));
  page('/library/courses', false, '/library/courses', lib(async (x, l) => { const q = (x.q.q ?? '').slice(0, 80), show = ['empty', 'retired'].includes(x.q.show ?? '') ? x.q.show! : ''; return html(x.reply, 200, coursesPage(c, x.staff, q, show, await l.courses(q, show), extra(x))); }));
  page('/library/courses/new', false, '/library/courses', lib(async (x, l) => html(x.reply, 200, coursePage(c, x.staff, undefined, (await l.courses('-', '')).programmes, x.draft ?? { ...(x.q.code ? { code: x.q.code.slice(0, 12) } : {}), ...(x.q.title ? { title: x.q.title.slice(0, 200) } : {}) }, extra(x)))));
  const oneCourse = async (l: LibrarySide, code: string) => { for (const show of ['', 'retired']) { const r = await l.courses(code, show), it = r.items.find((i) => i.code === code); if (it) return { it, programmes: r.programmes }; } return undefined; };
  page('/library/courses/:id', false, '/library/courses', lib(async (x, l) => { const r = await oneCourse(l, x.id); return r ? html(x.reply, 200, coursePage(c, x.staff, r.it, r.programmes, x.draft ?? {}, extra(x))) : k.notFound(x.reply); }));
  const read = (f: Fields) => ({ code: (f.code ?? '').trim(), title: (f.title ?? '').trim(), aliases: (f.aliases ?? '').trim(), credits: (f.credits ?? '').trim() === '' ? null : Number(f.credits), retired: f.retired !== undefined,
    offerings: Object.keys(f).flatMap((key) => { const m = /^o-([A-Z]{2,6})-(\d)$/.exec(key); return m ? [{ programme: m[1]!, semester: Number(m[2]) }] : []; }) });
  change('/library/courses', false, 'add a course', () => '/library/courses/new', lib(async (x: Post, l) => {
    try { const r = await l.add(read(x.f)); return x.say({ text: `${r.code} ${r.title} was added.` }, `/library/courses/${r.code}`); }
    catch (e) { const bad = k.no(e); return html(x.reply, 422, coursePage(c, x.staff, undefined, (await l.courses('-', '')).programmes, x.f, { note: bad })); }
  }));
  change('/library/courses/:id', false, 'change a course', (id) => `/library/courses/${id}`, lib(async (x: Post, l) => {
    try { const r = await l.change(x.id, read(x.f)); return x.say({ text: `${r.code} was saved.` }, `/library/courses/${r.code}`); }
    catch (e) { const bad = k.no(e), r = await oneCourse(l, x.id); return r ? html(x.reply, 422, coursePage(c, x.staff, r.it, r.programmes, x.f, { note: bad })) : x.say(bad, '/library/courses'); }
  }));
  change('/library/courses/:id/join', false, 'join two courses', (id, f) => (f.from === 'list' ? '/library/courses' : `/library/courses/${id}`), lib(async (x: Post, l) => {
    const into = (x.f.into ?? '').trim().toUpperCase().replace(/[\s-]/g, '');
    try { const files = await l.join(x.id, into); return x.say({ text: `${x.id} belongs to ${into} now. ${files} ${files === 1 ? 'file was' : 'files were'} moved.` }, x.f.from === 'list' ? '/library/courses' : `/library/courses/${isId(into) ? into : ''}`); }
    catch (e) { return x.say(k.no(e), x.f.from === 'list' ? '/library/courses' : `/library/courses/${x.id}`); }
  }));

  const filesAt = (f: Fields) => `/library/files${query({ q: (f.q ?? '').slice(0, 80), course: (f.of ?? f.course ?? '').slice(0, 12) })}`;
  page('/library/files', false, '/library/files', lib(async (x, l) => { const q = (x.q.q ?? '').trim().slice(0, 80), of = (x.q.course ?? '').trim().slice(0, 12); return html(x.reply, 200, filesPage(c, x.staff, q, of, q || of ? await l.files(q, of) : undefined, (id) => l.fileUrl(id), extra(x))); }));
  change('/library/files/:id', false, 'move a published file', (_id, f) => filesAt({ q: f.q ?? '', of: f.of ?? '' }), lib(async (x: Post, l) => {
    const year = whole(x.f.year), to = filesAt({ q: x.f.q ?? '', of: x.f.of ?? '' }); if (year === undefined) return k.notFound(x.reply);
    return done(x, to, () => l.move(x.id, { course: (x.f.course ?? '').trim(), year, ...(x.f.exam ? { exam: x.f.exam } : {}) }), `"${name(x, 'The file')}" was moved.`);
  }));
  page('/library/changes', false, '/library/changes', lib(async (x, l) => html(x.reply, 200, changesPage(c, x.staff, await l.changes()))));

  // ------------------------------------------------------------------------------------------------------------ Rentals
  page('/rentals', false, '/rentals', rent(async (x, r) => html(x.reply, 200, listingsPage(c, x.staff, await r.listings(), extra(x)))));
  change('/rentals/listings/:id', false, 'listing', () => '/rentals', rent(async (x: Post, r) => {
    return done(x, '/rentals', () => r.takeDown(x.id, (x.f.reason ?? '').trim()), `"${name(x, 'The listing')}" is not shown any more.`);
  }));
  const runningAt = (f: Fields) => `/rentals/running${query({ state: f.state, backend: f.backend, owner: f.owner, problems: f.problems })}`, short = (v: string | undefined) => (v && isId(v) ? v : undefined);
  const filter = (f: Fields) => ({ ...(short(f.state) ? { state: f.state! } : {}), ...(short(f.backend) ? { backend: f.backend! } : {}), ...(short(f.owner) ? { owner: f.owner! } : {}), ...(f.problems ? { problems: '1' } : {}) });
  page('/rentals/running', true, '/rentals/running', rent(async (x, r) => { const f = filter(x.q); return html(x.reply, 200, runningPage(c, x.staff, f, await r.running(f), extra(x))); }));
  change('/rentals/running/:id', true, 'rental', (_id, f) => runningAt(filter(f)), rent(async (x: Post, r) => {
    const what = x.f.what; if (what !== 'stop' && what !== 'unlock' && what !== 'delete') return k.notFound(x.reply);
    return done(x, runningAt(filter(x.f)), () => r.act(x.id, what, (x.f.reason ?? '').trim()), `${name(x, 'The rental')} ${{ stop: 'is being stopped', unlock: 'was unlocked', delete: 'is being deleted' }[what]}.`);
  }));
  page('/rentals/blocked', true, '/rentals/blocked', rent(async (x, r) => html(x.reply, 200, blockedPage(c, x.staff, await r.blocked(), extra(x)))));
  change('/rentals/blocked', true, 'person', () => '/rentals/blocked', rent(async (x: Post, r) => {
    const owner = (x.f.owner_sub ?? '').trim();
    return done(x, '/rentals/blocked', () => r.blockPerson(owner, (x.f.reason ?? '').trim()), 'The person cannot rent new services until you lift the block.');
  }));
  change('/rentals/blocked/:id/lift', true, 'person', () => '/rentals/blocked', rent(async (x: Post, r) => {
    return done(x, '/rentals/blocked', () => r.liftBlock(x.id), 'The block was lifted.');
  }));
  page('/rentals/reports', true, '/rentals/reports', rent(async (x, r) => { const state = ['resolved', 'dismissed'].includes(x.q.state ?? '') ? x.q.state! : 'open'; return html(x.reply, 200, reportsPage(c, x.staff, state, await r.reports(state), extra(x))); }));
  change('/rentals/reports/:id', true, 'abuse report', () => '/rentals/reports', rent(async (x: Post, r) => {
    const what = x.f.what; if (what !== 'stop' && what !== 'resolve' && what !== 'dismiss') return k.notFound(x.reply);
    return done(x, '/rentals/reports', () => r.close(x.id, what, (x.f.note ?? '').trim()), what === 'stop' ? 'The rental is being stopped, and the report is closed.' : 'The report is closed.');
  }));

  page('/rentals/plans', true, '/rentals/plans', rent(async (x, r) => html(x.reply, 200, plansPage(c, x.staff, await r.settings(), extra(x)))));
  const NUMBER: Note = { text: 'Please type whole numbers only. Nothing was changed.', bad: true };
  change('/rentals/plans/:id', true, 'plan', () => '/rentals/plans', rent(async (x: Post, r) => {
    const v = { cpu_millicores: whole(x.f.cpu), memory_mib: whole(x.f.memory), storage_gib: whole(x.f.storage) }, tokens = x.f.tokens === undefined ? undefined : whole(x.f.tokens), hours = x.f.hours?.trim() ? whole(x.f.hours) : null, db = x.f.database === undefined ? undefined : whole(x.f.database);
    if (Object.values(v).includes(undefined) || (x.f.tokens !== undefined && !tokens) || hours === undefined || (x.f.database !== undefined && db === undefined)) return x.say(NUMBER, '/rentals/plans');
    // One unit is one token in our ledger: both numbers move together, or members would see another price than they pay.
    return done(x, '/rentals/plans', () => r.plan(x.id, { ...v, active: x.f.active !== undefined, ...(tokens ? { tokens_per_week: tokens, units_per_week: tokens } : {}), ...(x.f.hours === undefined ? {} : { weekly_hours: hours }), ...(db === undefined ? {} : { database_mib: db }) }), `${name(x, 'The plan')} was saved. It counts for new terms.`);
  }));
  change('/rentals/places/:id', true, 'places', () => '/rentals/plans', rent(async (x: Post, r) => {
    const places = x.f.places?.trim() ? whole(x.f.places) : null, paid = whole(x.f.paid); if (places === undefined || paid === undefined) return x.say(NUMBER, '/rentals/plans');
    return done(x, '/rentals/plans', () => r.places(x.id, { places, paid_only: paid }), 'The places were saved.');
  }));
  change('/rentals/limits', true, 'limits', () => '/rentals/plans', rent(async (x: Post, r) => {
    const v = Object.fromEntries(['max_rentals', 'creates_per_hour', 'cpu_millicores', 'memory_mib', 'storage_gib'].filter((n) => x.f[n] !== undefined).map((n) => [n, whole(x.f[n])]));
    return Object.values(v).includes(undefined) ? x.say(NUMBER, '/rentals/plans') : done(x, '/rentals/plans', () => r.limits(v), 'The limits were saved.');
  }));
  page('/rentals/switches', true, '/rentals/switches', rent(async (x, r) => html(x.reply, 200, switchesPage(c, x.staff, await r.switches(), extra(x)))));
  change('/rentals/switches/:id', true, 'switch', () => '/rentals/switches', rent(async (x: Post, r) => {
    const what = x.f.what; if (what !== 'open' && what !== 'pause' && what !== 'stop') return k.notFound(x.reply);
    return done(x, '/rentals/switches', () => r.turn(x.id === 'all' ? '*' : x.id, what, (x.f.reason ?? '').trim()), { open: 'It is open again.', pause: 'It is paused.', stop: 'It is paused, and everything that runs there is being stopped.' }[what]);
  }));

  // ------------------------------------------------------------------------------------------------------------ AuthBahn
  const bahn = <X extends Ctx>(f: (x: X, b: AuthbahnSide) => Promise<unknown>) => with_<AuthbahnSide, X>('authbahn', 'AuthBahn', (a, x) => new AuthbahnSide(a, x.staff.accessToken, x.req.id), f);
  const bahnAt = (f: Fields) => `/authbahn${query({ at: f.at && BAHN[f.at] ? f.at : undefined, q: f.q?.slice(0, 80) })}`;
  page('/authbahn', false, '/authbahn', bahn(async (x, b) => { const at = x.q.at ?? ''; if (BAHN[at] === undefined || (at === 'members' && !x.staff.admin)) return k.notFound(x.reply); return html(x.reply, 200, authbahnPage(c, x.staff, at, (x.q.q ?? '').trim().toLowerCase().slice(0, 80), await b.all(), extra(x))); }));
  const SAID: Record<string, string> = { add: 'is on the fast list now', refuse: 'was refused', unfast: 'is not on the fast list any more', block: 'is blocked for everybody', unblock: 'is not blocked any more', end: 'The member was disconnected.', time_yes: 'The time was given.', time_no: 'The request was refused.' };
  change('/authbahn', false, 'AuthBahn', (_id, f) => bahnAt(f), bahn(async (x: Post, b) => {
    const what = x.f.what ?? '', target = (x.f.target ?? '').trim().toLowerCase(); if (!Object.hasOwn(SAID, what) || (!['add', 'refuse'].includes(what) && !x.staff.admin)) return k.notFound(x.reply);
    return done(x, bahnAt(x.f), () => b.act(what, target, (x.f.note ?? '').trim()), SAID[what]!.endsWith('.') ? SAID[what]! : `${target} ${SAID[what]}.`);
  }));
}
