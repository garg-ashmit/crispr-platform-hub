import { appPages } from './app-routes.js';
import { docsPage } from './view.js';
import { Readable } from 'node:stream';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Auth, Staff } from './auth.js';
import type { Config } from './config.js';
import { ACTIONS, APP_STATES, CATEGORIES, One, OneError, STATES, TYPES, isId, query, type Action, type HelpStatus, type Target } from './one.js';
import { APP_STATE, CATEGORY, SAFE, accountsPage, appsPage, carry, clubsPage, helpOnePage, helpPage, jobPage, peoplePage, previewPage, tokensPage, troublePage, type Carried, type Fields, type Note } from './pages.js';

/** The pages that work with the staff API of Crispr One. Every call is made with the token of the person who clicked; Crispr One decides again about each one. */
export interface Tools {
  c: Config; auth: Auth;
  html(reply: FastifyReply, status: number, page: string): FastifyReply;
  notFound(reply: FastifyReply): FastifyReply;
  sid(req: FastifyRequest): string | undefined;
  jar(req: FastifyRequest): Record<string, string>;
  noteCookie: string;
  cookie(name: string, value: string, age?: number): string;
  signIn(reply: FastifyReply, o: { mustLogin?: boolean; back?: string; renew?: { sub: string; until: Date } }): Promise<FastifyReply>;
  ended(reply: FastifyReply): FastifyReply;
}
export interface Ctx { req: FastifyRequest; reply: FastifyReply; staff: Staff; one: One; q: Fields; id: string; note: Note | undefined; draft: Fields | undefined; say(note: Note, to: string): FastifyReply }
export interface Post extends Ctx { f: Fields; key: string }

const RENEWED = 'Your sign-in was renewed in between. Nothing was sent yet: please look at it and send it again.';
const UNSURE = 'Crispr One gave no answer, so we do not know whether it was done. Sending it again is safe: it is never done twice.';
const TEXT: Record<string, string> = {
  code_wrong: 'The code was wrong. Nothing was changed.', code_used: 'This code was used already. Wait for the next one in your authenticator app.', code_locked: 'Too many wrong codes. Wait 15 minutes, then try again.',
  last_admin: 'The last admin cannot be changed.', own_account: 'Nobody changes the own role.', preview_expired: 'This check is older than 10 minutes. Please begin again.',
  already_decided: 'Somebody else has decided this already.', not_found_person: 'Nobody with this roll number or e-mail has signed in to Crispr One yet.',
  file_not_ready: 'The file is still being checked for viruses. Try again in a few minutes.', staff_account: 'This is a moderator or an admin. Their account type cannot be changed here.',
  no_people: 'Nobody belongs to this group. Nothing was changed.', rate_limited: 'Too many requests. Wait a minute, then try again.', not_found: 'This does not exist any more.',
  unavailable: 'Crispr One cannot check authenticator codes at the moment. Nothing was changed.', club_no_earn: 'Clubs do not earn tokens. They get them only through a club request.',
  idempotency_key_required: 'The form was not complete. Please open the page again and send it once more.', idempotency_conflict: 'This form was sent before with other content. Please open the page again and check what was done.',
  no_address: 'This app has no address in the settings of Crispr One yet, so it cannot be switched on.',
};
/** Why it was not done, for the person: our own words for the codes we know, otherwise the words of Crispr One (they say what was wrong with a request). */
const why = (e: OneError): string => (!e.app && Object.hasOwn(TEXT, e.code) ? TEXT[e.code]! : e.unknown ? (e.app ? `${e.app} gave no answer, so it is not known whether it was done. Please check before you send it again.` : UNSURE) : e.code === 'fresh_sign_in_required' ? 'Crispr One does not confirm yet that your second factor is new. Nothing was changed.' : e.detail || (e.code === 'invalid_request' ? 'Something in the form is not right. Please check it.' : e.status === 403 ? 'You do not have the right to do this.' : e.status === 404 ? TEXT.not_found! : e.status === 429 ? TEXT.rate_limited! : `It was not done, and ${e.app || 'Crispr One'} gave no reason.`));
const refused = (e: unknown): OneError => { if (e instanceof OneError && e.status !== 401) return e; throw e; };
/** The same key again only when nobody knows how it ended; after a clear "no" it is a new try. */
const again = (e: OneError, key: string) => (e.unknown ? { key } : {});
const pick = <T extends string>(all: readonly T[], v: string | undefined): T | undefined => (all.includes(v as T) ? (v as T) : undefined);
const code = (f: Fields) => (f.code ?? '').replace(/\s/g, '');
const NO_CODE: Note = { text: 'Please type the 6 digits from your authenticator app.', bad: true };
const one = (v: unknown, max = 5000): string | undefined => (typeof v === 'string' && v.length <= max ? v : undefined);
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

/** The form of the token page as a target, or what is missing. */
export function readTokens(f: Fields): { target: Target; action: Action; amount?: number } | string {
  const action = pick(ACTIONS, f.action); if (!action) return 'Please choose what to do.';
  const int = (k: string, min: number, max: number) => { const v = (f[k] ?? '').trim(), x = Number(v); return /^\d{1,4}$/.test(v) && x >= min && x <= max ? x : undefined; };
  const letters = (k: string) => { const v = (f[k] ?? '').trim().toLowerCase(); return /^[a-z]{2,10}$/.test(v) ? v : undefined; };
  let amount: number | undefined;
  if (action === 'give' || action === 'take') { amount = int('amount', 1, 99); if (amount === undefined) return 'The number of tokens must be a whole number from 1 to 99.'; }
  const year = int('year', 2000, 2099), branch = letters('branch'), typed = (f.program ?? '').trim(), program = letters('program');
  const YEAR = 'Please type the admission year with four digits, such as 2025.', BRANCH = 'Please type the branch in letters, such as cse.', PROGRAM = 'Please type the programme letters, the ones before the year in a roll number, such as bt.';
  const p = program ? { program } : {}, ok = (target: Target) => ({ target, action, ...(amount === undefined ? {} : { amount }) });
  if (f.kind !== 'person' && f.kind !== 'everyone' && typed && !program) return PROGRAM;
  switch (f.kind) {
    case 'person': { const who = (f.who ?? '').trim().toLowerCase(); return /^[\w.+-]{3,60}(@[\w.-]{3,60})?$/.test(who) ? ok({ kind: 'person', who }) : 'Please type a roll number or an e-mail address.'; }
    case 'everyone': return ok({ kind: 'everyone', include: [...(f.club ? ['club' as const] : []), ...(f.staff ? ['staff' as const] : [])] });
    case 'year': return year ? ok({ kind: 'year', year, ...p }) : YEAR;
    case 'branch': return branch ? ok({ kind: 'branch', branch, ...p }) : BRANCH;
    case 'year_branch': return !year ? YEAR : !branch ? BRANCH : ok({ kind: 'year_branch', year, branch, ...p });
    case 'range': {
      const from = int('from', 1, 9999), to = int('to', 1, 9999);
      return !program ? PROGRAM : !year ? YEAR : !branch ? BRANCH : from === undefined || to === undefined || from > to ? 'Please type two numbers, the smaller one first.' : ok({ kind: 'range', program, year, branch, from, to });
    }
    default: return 'Please choose who.';
  }
}

export function staffPages(app: FastifyInstance, t: Tools): void {
  const { c, auth, html } = t;
  const fields = (v: unknown): Fields => { const out: Fields = {}; for (const [k, x] of v instanceof URLSearchParams ? v : Object.entries((v ?? {}) as object)) { const s = one(x, 20_000); if (s !== undefined && !Object.hasOwn(out, k)) out[k] = s; } return out; };

  const context = async (req: FastifyRequest, reply: FastifyReply, sid: string, staff: Staff, at: string | undefined): Promise<Ctx> => {
    const note = at === undefined ? undefined : auth.open<Note>(t.jar(req)[t.noteCookie], 'note', staff.sub);
    if (at !== undefined && t.jar(req)[t.noteCookie]) reply.header('set-cookie', t.cookie(t.noteCookie, '', 0));
    return {
      req, reply, staff, one: new One(c.one.api, staff.accessToken, req.id), q: fields(req.query), id: String((req.params as Fields).id ?? ''), note, draft: at === undefined ? undefined : await auth.takeDraft(sid, at),
      say: (n, to) => reply.header('set-cookie', t.cookie(t.noteCookie, auth.seal(n, 'note', staff.sub), 60)).redirect(to, 303),
    };
  };
  /** 401: the token is of no use. 403 on a page: the role is gone. Otherwise the person learns that it does not work now. */
  const trouble = async (e: unknown, req: FastifyRequest, reply: FastifyReply, sid: string, staff: Staff, at: string) => {
    if (!(e instanceof OneError)) throw e;
    req.log.warn({ status: e.status, code: e.code, ...(e.app ? { app: e.app } : {}) }, e.app ? 'an app gave no usable answer' : 'Crispr One gave no usable answer');
    // The session belongs to Crispr One. What another app thinks of it never ends it.
    if (e.app) return html(reply, e.unknown || e.status === 401 || (e.status === 404 && req.method === 'GET') ? 502 : e.status, troublePage(c, staff, at, e.status === 401 ? `${e.app} did not accept your sign-in. Sign out and in again; if it stays, tell the admins.` : e.unknown && req.method === 'GET' ? `${e.app} does not answer. Please try again in a moment.` : e.status === 404 && req.method === 'GET' ? `This version of ${e.app} cannot do this yet.` : why(e)));
    if (e.status === 401) { await auth.drop(sid); return t.ended(reply); }
    if (e.status === 403 && req.method === 'GET') { await auth.drop(sid); return t.notFound(reply.header('set-cookie', t.cookie(t.noteCookie, '', 0))); }
    if (e.status === 404) return t.notFound(reply);
    return html(reply, e.unknown ? 502 : e.status, troublePage(c, staff, at, e.unknown ? (req.method === 'POST' ? UNSURE : 'Crispr One does not answer. Please try again in a moment.') : why(e)));
  };

  const page = (path: string, admin: boolean, at: string, f: (x: Ctx) => Promise<unknown>, o: { file?: boolean } = {}) => app.get(path, async (req, reply) => {
    const id = (req.params as Fields).id;
    const sid = t.sid(req), found = await auth.find(sid), here = req.url.length <= 500 && /^\/[\w\-/?=&.%+@]*$/.test(req.url) && !req.url.startsWith('//') ? req.url : at;
    if (o.file && found.state !== 'ok' && /^(image|video)$/.test(String(req.headers['sec-fetch-dest']))) return t.notFound(reply);           // a picture cannot sign in
    if (found.state === 'renew') return t.signIn(reply, { renew: found, back: here });
    if (found.state !== 'ok') return t.signIn(reply, { mustLogin: found.state === 'ended', back: here });
    if ((admin && !found.staff.admin) || (id !== undefined && !isId(id))) return t.notFound(reply);
    try { return await f(await context(req, reply, sid!, found.staff, o.file ? undefined : req.url.split('?')[0])); } catch (e) { return trouble(e, req, reply, sid!, found.staff, at); }
  });
  /** draft: the page where typed text comes back when the token was just over. */
  const change = (path: string, admin: boolean, what: string, draft: (id: string, f: Fields) => string, f: (x: Post) => Promise<unknown>) => app.post(path, async (req, reply) => {
    const sid = t.sid(req), found = await auth.find(sid), v = fields(req.body), id = String((req.params as Fields).id ?? '');
    if (found.state !== 'ok' && found.state !== 'renew') return t.signIn(reply, { mustLogin: found.state === 'ended' });
    if ((id && !isId(id)) || v.csrf !== (found.state === 'ok' ? found.staff.csrf : found.csrf) || !UUID.test(v.key ?? '')) return t.notFound(reply);
    if (found.state === 'renew') {
      const { csrf: _1, key: _2, code: _3, ...kept } = v, back = draft(id, v);                                       // the code is never kept
      await auth.keepDraft(sid!, { path: back.split('?')[0]!, fields: { ...kept, id } });
      return t.signIn(reply, { renew: found, back });
    }
    if (admin && !found.staff.admin) return t.notFound(reply);
    try {
      const done = await f({ ...(await context(req, reply, sid!, found.staff, undefined)), f: v, key: v.key! });
      req.log.info({ sub: found.staff.sub, what, ...(id ? { id } : {}), status: reply.statusCode }, 'asked Crispr One');
      return done;
    } catch (e) {
      // Some changes need a second factor of the last minutes: sign in again, and the form comes back as it was. Only once, or it would go round in circles.
      if (e instanceof OneError && e.code === 'fresh_sign_in_required' && !v.again) {
        const { csrf: _1, key: _2, code: _3, ...kept } = v, back = draft(id, v);
        await auth.keepDraft(sid!, { path: back.split('?')[0]!, fields: { ...kept, id: kept.id ?? id, again: '1' } });
        return t.signIn(reply, { mustLogin: true, back });
      }
      return trouble(e, req, reply, sid!, found.staff, draft(id, v));
    }
  });
  const renewed = (x: Ctx): Note | undefined => (x.draft ? { text: RENEWED, bad: true } : x.note);

  // Accounts waiting
  page('/accounts', false, '/accounts', async (x) => {
    const decided = x.q.state === 'decided';
    return html(x.reply, 200, accountsPage(c, x.staff, decided, await x.one.accounts(decided, x.q.cursor), renewed(x)));
  });
  const accounts = (f: Fields) => `/accounts${f.state === 'decided' ? '?state=decided' : ''}`;
  change('/accounts/:id', false, 'category', (_id, f) => accounts(f), async (x) => {
    const category = pick(CATEGORIES, x.f.category); if (!category) return t.notFound(x.reply);
    try { await x.one.decide(x.id, category, x.key); } catch (e) { return x.say({ text: why(refused(e)), bad: true }, accounts(x.f)); }
    return x.say({ text: `${x.f.name?.slice(0, 100) || 'The account'} is now: ${CATEGORY[category]}. A wrong click can be corrected under "Decided".` }, accounts(x.f));
  });

  // Help requests
  page('/help', false, '/help', async (x) => {
    const f = { status: pick(STATES, x.q.status) ?? 'open' as HelpStatus, ...(pick(TYPES, x.q.type) ? { type: x.q.type! } : {}), ...(x.q.app && isId(x.q.app) ? { app: x.q.app } : {}) };
    return html(x.reply, 200, helpPage(c, x.staff, f, await x.one.helpList({ ...f, ...(x.q.cursor ? { cursor: x.q.cursor } : {}) }), x.note));
  });
  page('/help/:id', false, '/help', async (x) => html(x.reply, 200, helpOnePage(c, x.staff, await x.one.help(x.id), { ...(renewed(x) ? { note: renewed(x)! } : {}), ...(x.draft?.text ? { text: x.draft.text } : {}) })));
  change('/help/:id/reply', false, 'reply', (id) => `/help/${id}`, async (x) => {
    const text = (x.f.text ?? '').replace(/\r\n/g, '\n').trim(), show = async (note: Note, more = {}) => html(x.reply, 422, helpOnePage(c, x.staff, await x.one.help(x.id), { note, text, ...more }));
    if (!text || text.length > 2000) return show({ text: text ? 'The reply is longer than 2,000 characters.' : 'The reply is empty.', bad: true });
    try { await x.one.reply(x.id, text, x.key); } catch (e) { const r = refused(e); return show({ text: why(r), bad: true }, again(r, x.key)); }
    return x.say({ text: 'Your reply was sent.' }, `/help/${x.id}`);
  });
  change('/help/:id/status', false, 'status', (id) => `/help/${id}`, async (x) => {
    const status = pick(STATES, x.f.status); if (!status) return t.notFound(x.reply);
    try { await x.one.setStatus(x.id, status, x.key); } catch (e) { return x.say({ text: why(refused(e)), bad: true }, `/help/${x.id}`); }
    return x.say({ text: `The status is now: ${{ open: 'Open', working: 'Working', done: 'Done' }[status]}.` }, `/help/${x.id}`);
  });
  page('/help/:id/files/:file', false, '/help', async (x) => {
    const file = (x.req.params as Fields).file!; if (!isId(file)) return t.notFound(x.reply);
    const range = x.req.headers.range, stop = new AbortController(); x.reply.raw.on('close', () => stop.abort());
    const res = await x.one.file(x.id, file, range && /^bytes=\d*-\d*$/.test(range) ? range : undefined, stop.signal);
    if ((res.status !== 200 && res.status !== 206) || !res.body) throw await x.one.refusal(res);
    // What was sent by a student is never a page of ours: only known pictures and videos are shown, everything else is saved, and nothing in it can run.
    const type = (res.headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase(), show = Object.hasOwn(SAFE, type) && x.q.download === undefined;
    const sent = /filename\*=UTF-8''([^;\s]+)/i.exec(res.headers.get('content-disposition') ?? '')?.[1] ?? /filename="([^"]+)"/i.exec(res.headers.get('content-disposition') ?? '')?.[1] ?? 'file';
    let name = sent; try { name = decodeURIComponent(sent); } catch { /* as it is */ }
    name = [...name.replace(/[\p{C}/\\]/gu, '_')].slice(0, 120).join('');
    x.reply.code(res.status).headers({ 'content-type': show ? type : 'application/octet-stream', 'content-security-policy': "default-src 'none'; sandbox", 'content-disposition': `${show ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(name).replace(/['()*]/g, (z) => `%${z.charCodeAt(0).toString(16)}`)}`, 'cross-origin-resource-policy': 'same-origin' });
    for (const h of ['content-length', 'content-range', 'accept-ranges']) { const v = res.headers.get(h); if (v && !res.headers.get('content-encoding')) x.reply.header(h, v); }
    return x.reply.send(Readable.fromWeb(res.body as Parameters<typeof Readable.fromWeb>[0]));
  }, { file: true });

  // Admins: people
  const search = (q: string) => `/people${query({ q })}`;
  page('/people', true, '/people', async (x) => {
    const q = (x.q.q ?? '').trim().slice(0, 100);
    return html(x.reply, 200, peoplePage(c, x.staff, q, q.length >= 2 ? await x.one.people(q) : undefined, { ...(renewed(x) ? { note: renewed(x)! } : {}), ...(x.draft?.id ? { open: x.draft.id } : {}) }));
  });
  change('/people/:id', true, 'moderator', (_id, f) => search((f.q ?? '').slice(0, 100)), async (x) => {
    const q = (x.f.q ?? '').slice(0, 100), on = x.f.on === 'true', who = x.f.name?.slice(0, 100) || 'The person';
    const show = async (note: Note, more = {}) => html(x.reply, 422, peoplePage(c, x.staff, q, await x.one.people(q), { note, open: x.id, ...more }));
    if (!/^\d{6}$/.test(code(x.f))) return show(NO_CODE);
    try { await x.one.moderator(x.id, on, code(x.f), x.key); } catch (e) { const r = refused(e); return show({ text: why(r), bad: true }, again(r, x.key)); }
    return x.say({ text: on ? `${who} is now a moderator.` : `${who} is not a moderator any more. All their sessions were ended.` }, search(q));
  });

  // Admins: tokens
  page('/tokens', true, '/tokens', async (x) => html(x.reply, 200, tokensPage(c, x.staff, x.draft ?? (x.q.who ? { who: x.q.who.slice(0, 100) } : {}), renewed(x))));
  change('/tokens', true, 'preview', () => '/tokens', async (x) => {
    const r = readTokens(x.f); if (typeof r === 'string') return html(x.reply, 422, tokensPage(c, x.staff, x.f, { text: r, bad: true }));
    let p: Carried;
    try { p = carry(await x.one.preview(r.target, r.action, r.amount, x.key), r.action, r.amount, r.target); }
    catch (e) { const o = refused(e); return html(x.reply, o.unknown ? 502 : 422, tokensPage(c, x.staff, x.f, { text: o.unknown ? 'Crispr One does not answer. Nothing was changed.' : why(o), bad: true })); }
    return html(x.reply, 200, previewPage(c, x.staff, p, auth.seal(p, 'preview', x.staff.sub)));
  });
  page('/tokens/check', true, '/tokens', async (x) => {
    const p = auth.open<Carried>(x.draft?.sealed, 'preview', x.staff.sub);
    return p ? html(x.reply, 200, previewPage(c, x.staff, p, x.draft!.sealed!, { note: { text: RENEWED, bad: true }, reason: x.draft!.reason ?? '' })) : x.reply.redirect('/tokens', 303);
  });
  change('/tokens/apply', true, 'apply', () => '/tokens/check', async (x) => {
    const p = auth.open<Carried>(x.f.sealed, 'preview', x.staff.sub); if (!p) return t.notFound(x.reply);
    const reason = (x.f.reason ?? '').trim(), show = (note: Note, more = {}) => html(x.reply, 422, previewPage(c, x.staff, p, x.f.sealed!, { note, reason, ...more }));
    if (!reason || reason.length > 200) return show({ text: 'Please give a reason of at most 200 characters.', bad: true });
    if (!/^\d{6}$/.test(code(x.f))) return show(NO_CODE);
    let job: string;
    try { job = await x.one.apply(p.id, reason, code(x.f), x.key); }
    catch (e) { const r = refused(e); return r.code === 'preview_expired' ? x.say({ text: why(r), bad: true }, '/tokens') : show({ text: why(r), bad: true }, again(r, x.key)); }
    return x.reply.redirect(`/tokens/jobs/${job}`, 303);
  });
  page('/tokens/jobs/:id', true, '/tokens', async (x) => {
    const j = await x.one.job(x.id);
    if (j.state === 'waiting' || j.state === 'running') x.reply.header('refresh', '2');
    return html(x.reply, 200, jobPage(c, x.staff, j));
  });

  // Admins: club requests
  page('/clubs', true, '/clubs', async (x) => html(x.reply, 200, clubsPage(c, x.staff, await x.one.clubs(x.q.cursor), { ...(renewed(x) ? { note: renewed(x)! } : {}), ...(x.draft ? { open: x.draft.id ?? '', decision: x.draft.decision ?? '', text: x.draft.text ?? '' } : {}) })));
  change('/clubs/:id', true, 'club request', () => '/clubs', async (x) => {
    const decision = pick(['yes', 'no'] as const, x.f.decision); if (!decision) return t.notFound(x.reply);
    const text = (x.f.text ?? '').replace(/\r\n/g, '\n').trim(), books = decision === 'yes' && x.f.kind === 'tokens', who = x.f.name?.slice(0, 100) || 'The club';
    const show = async (note: Note, more = {}) => html(x.reply, 422, clubsPage(c, x.staff, await x.one.clubs(), { note, open: x.id, decision, text, ...more }));
    if (text.length > 1000 || (decision === 'no' && !text)) return show({ text: text ? 'The text is longer than 1,000 characters.' : 'Please tell the club why.', bad: true });
    if (books && !/^\d{6}$/.test(code(x.f))) return show(NO_CODE);
    try { await x.one.decideClub(x.id, decision, text, books ? code(x.f) : undefined, x.key); } catch (e) { const r = refused(e); return show({ text: why(r), bad: true }, again(r, x.key)); }
    return x.say({ text: decision === 'no' ? `${who} was told no.` : books ? `Yes to ${who}. The tokens are booked.` : `Yes to ${who}. Now set it up by hand.` }, '/clubs');
  });

  // Admins: the buttons on the home page of Crispr One
  page('/docs', false, '/docs', async (x) => html(x.reply, 200, docsPage(c, x.staff)));
  page('/apps', true, '/apps', async (x) => {
    try { return html(x.reply, 200, appsPage(c, x.staff, await x.one.apps(), renewed(x))); }
    catch (e) { if (e instanceof OneError && e.status === 404) return html(x.reply, 502, troublePage(c, x.staff, '/apps', 'This version of Crispr One cannot switch apps yet.')); throw e; }
  });
  change('/apps/:id', true, 'app button', () => '/apps', async (x) => {
    const state = pick(APP_STATES, x.f.state); if (!state) return t.notFound(x.reply);
    try { await x.one.setApp(x.id, state, x.key); } catch (e) { return x.say({ text: why(refused(e)), bad: true }, '/apps'); }
    return x.say({ text: `${x.f.name?.slice(0, 100) || 'The app'} is now: ${APP_STATE[state]}.` }, '/apps');
  });

  // What the "no" of an app means for the page. A new sign-in is not a "no": it goes up to change().
  const no = (e: unknown): Note => { const x = refused(e); if (x.code === 'fresh_sign_in_required') throw x; return { text: why(x), bad: true }; };
  appPages({ c, html, notFound: (r) => t.notFound(r), page, change, no });
}
