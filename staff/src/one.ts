/**
 * The staff API of Crispr One (README.md), the side that asks. Crispr One owns people, roles, tokens and help requests and decides about every call;
 * nothing of it is kept here. Every answer is checked before it is shown: a wrong number is worse than "not reachable".
 */
export interface Person { id: string; rollNo: string | null; realName: string; displayName: string; email: string }
export type Category = 'student' | 'teacher' | 'club';
export interface Account extends Person { createdAt: Date; decided: { category: Category; at: Date; by: string } | null }
export type Role = 'student' | 'teacher' | 'club' | 'moderator' | 'admin';
export interface Found extends Person { role: Role; secondFactor: boolean }
export type HelpType = 'bug' | 'feature' | 'feedback';
export type HelpStatus = 'open' | 'working' | 'done';
export interface HelpRow { id: string; type: HelpType; app: string; status: HelpStatus; adminsOnly: boolean; createdAt: Date; from: Person; excerpt: string; files: number }
export interface HelpFile { id: string; name: string; size: number; type: string; state: 'waiting' | 'ok' | 'refused' }
export interface Help extends Omit<HelpRow, 'excerpt' | 'files'> { text: string; files: HelpFile[]; replies: { at: Date; by: string; text: string }[] }
export type Action = 'give' | 'take' | 'freeze' | 'unfreeze';
export type Target =
  | { kind: 'person'; who: string } | { kind: 'everyone'; include: ('club' | 'staff')[] } | { kind: 'year'; year: number; program?: string } | { kind: 'branch'; branch: string; program?: string }
  | { kind: 'year_branch'; year: number; branch: string; program?: string } | { kind: 'range'; program: string; year: number; branch: string; from: number; to: number };
export interface Preview { id: string; people: number; total: number; sample: { realName: string; rollNo: string | null }[]; expiresAt: Date }
export interface Job { id: string; state: 'waiting' | 'running' | 'done' | 'failed'; done: number; people: number; tokens: number; skipped: number }
export interface ClubRequest { id: string; kind: 'tokens' | 'machine' | 'hosting'; club: Person; amount: number | null; cpu: number | null; memoryGb: number | null; diskGb: number | null; why: string; createdAt: Date }
export type AppState = 'on' | 'soon';
/** The button of an app on the home page of Crispr One. */
export interface AppRow { id: string; name: string; state: AppState; hasAddress: boolean }
export interface List<T> { items: T[]; next: string | null }

/** status 0: no usable answer. After a change that means: nobody knows whether it was done. */
export class OneError extends Error {
  /** app: who gave the answer; empty for Crispr One itself */
  constructor(readonly status: number, readonly code: string, readonly detail = '', readonly app = '') { super(`${status || 'no answer'} ${code}`); }
  /** "unavailable" is a clear no of Crispr One itself, although it comes with 503. */
  get unknown() { return this.status === 0 || (this.status >= 500 && this.code !== 'unavailable'); }
}

export type Raw = Record<string, unknown>;
export const bad = (what: string): never => { throw new OneError(0, `bad answer: ${what}`); };
export const obj = (v: unknown, w: string): Raw => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Raw) : bad(w));
export const str = (v: unknown, w: string, max = 300): string => (typeof v === 'string' && v.length <= max ? v : bad(w));
const id = (v: unknown): string => (typeof v === 'string' && isId(v) ? v : bad('id'));
export const num = (v: unknown, w: string): number => (typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 ? v : bad(w));
export const flag = (v: unknown, w: string): boolean => (typeof v === 'boolean' ? v : bad(w));
export const time = (v: unknown, w: string): Date => (typeof v === 'string' && /^\d{4}-\d\d-\d\dT[\d:.]+(Z|[+-]\d\d:\d\d)$/.test(v) && !Number.isNaN(Date.parse(v)) ? new Date(v) : bad(w));
export const oneOf = <T extends string>(v: unknown, all: readonly T[], w: string): T => (all.includes(v as T) ? (v as T) : bad(w));
export const many = <T>(v: unknown, w: string, max: number, f: (x: Raw) => T): T[] => (Array.isArray(v) && v.length <= max ? v.map((x) => f(obj(x, w))) : bad(w));
export const maybe = <T>(v: unknown, f: (x: unknown) => T): T | null => (v === null || v === undefined ? null : f(v));

export const isId = (v: string) => /^[\w-]{1,64}$/.test(v);
export const TYPES = ['bug', 'feature', 'feedback'] as const, STATES = ['open', 'working', 'done'] as const, CATEGORIES = ['student', 'teacher', 'club'] as const, ACTIONS = ['give', 'take', 'freeze', 'unfreeze'] as const, APP_STATES = ['on', 'soon'] as const;

const person = (x: Raw): Person => ({ id: id(x.id), rollNo: maybe(x.roll_no, (v) => str(v, 'roll_no', 40)), realName: str(x.real_name ?? '', 'real_name'), displayName: str(x.display_name ?? '', 'display_name'), email: str(x.email, 'email') });
const helpHead = (x: Raw) => ({ id: id(x.id), type: oneOf(x.type, TYPES, 'type'), app: str(x.app_name ?? x.app, 'app', 60), status: oneOf(x.status, STATES, 'status'), adminsOnly: flag(x.admins_only, 'admins_only'), createdAt: time(x.created_at, 'created_at'), from: person(obj(x.from, 'from')) });

const MAX_BYTES = 1024 * 1024;
const problem = (status: number, text: string, app = ''): OneError => {
  let v: unknown; try { v = JSON.parse(text); } catch { /* no reason given */ }
  const p = (v && typeof v === 'object' ? v : {}) as Raw;
  return new OneError(status, typeof p.code === 'string' && /^[a-z_]{1,40}$/.test(p.code) ? p.code : 'refused', [p.title, p.detail].filter((x): x is string => typeof x === 'string' && (!!app || x === p.detail)).join('. ').replace(/\.\. /g, '. ').slice(0, 300), app);
};

/** One question to an app, with the token of the person who clicked. The answer is read whole, never longer than MAX_BYTES, and never from another address. */
export async function ask(url: string, method: 'GET' | 'POST' | 'PATCH', o: { token: string; requestId: string; body?: unknown; key?: string; app?: string }): Promise<Raw> {
  let status: number, text: string;
  try {
    const res = await fetch(url, {
      method, redirect: 'error', signal: AbortSignal.timeout(method === 'GET' ? 5000 : 10_000),
      headers: { authorization: `Bearer ${o.token}`, accept: 'application/json', 'x-request-id': o.requestId, ...(method === 'GET' ? {} : { 'content-type': 'application/json' }), ...(o.key ? { 'idempotency-key': o.key } : {}) },
      ...(method === 'GET' ? {} : { body: JSON.stringify(o.body ?? {}) }),
    });
    status = res.status;
    let n = 0; const parts: Uint8Array[] = [];
    for await (const p of res.body ?? []) { n += p.length; if (n > MAX_BYTES) throw new Error('answer too long'); parts.push(p); }
    text = Buffer.concat(parts).toString('utf8');
  } catch (e) {
    const err = e as Error & { cause?: { code?: string } };
    throw new OneError(0, err.name === 'TimeoutError' ? 'timeout' : (err.cause?.code ?? err.message).slice(0, 80), '', o.app);
  }
  if (status < 200 || status > 299) throw problem(status, text, o.app);
  let v: unknown; try { v = text ? JSON.parse(text) : {}; } catch { v = undefined; }
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new OneError(0, 'not JSON', '', o.app);
  return v as Raw;
}

export class One {
  constructor(private base: string, private token: string, private requestId: string) {}

  private call(method: 'GET' | 'POST', path: string, o: { body?: unknown; key?: string } = {}): Promise<Raw> { return ask(`${this.base}/v1/staff/${path}`, method, { ...o, token: this.token, requestId: this.requestId }); }
  private async list<T>(path: string, f: (x: Raw) => T): Promise<List<T> & { raw: Raw }> {
    const v = await this.call('GET', path);
    return { items: many(v.items, 'items', 200, f), next: maybe(v.next_cursor, (c) => str(c, 'next_cursor')), raw: v };
  }

  accounts(decided: boolean, cursor?: string): Promise<List<Account>> {
    return this.list(`accounts/waiting${query({ state: decided ? 'decided' : undefined, cursor })}`, (x) => ({ ...person(x), createdAt: time(x.created_at, 'created_at'),
      decided: decided ? { category: oneOf(x.category, CATEGORIES, 'category'), at: time(x.decided_at, 'decided_at'), by: str(x.decided_by, 'decided_by') } : null }));
  }
  async decide(who: string, category: Category, key: string) { await this.call('POST', `accounts/${who}/category`, { body: { category }, key }); }

  async helpList(f: { status: HelpStatus; type?: string; app?: string; cursor?: string }): Promise<List<HelpRow> & { apps: { id: string; name: string }[] }> {
    const l = await this.list(`help${query(f)}`, (x) => ({ ...helpHead(x), excerpt: str(x.excerpt, 'excerpt', 1000), files: num(x.files, 'files') }));
    return { items: l.items, next: l.next, apps: l.raw.apps === undefined ? [] : many(l.raw.apps, 'apps', 50, (a) => ({ id: id(a.id), name: str(a.name, 'app name', 60) })) };
  }
  async help(which: string): Promise<Help> {
    const x = await this.call('GET', `help/${which}`);
    return { ...helpHead(x), text: str(x.text, 'text', 50_000),
      files: many(x.files, 'files', 20, (f) => ({ id: id(f.id), name: str(f.name, 'file name'), size: num(f.size, 'size'), type: str(f.content_type, 'content_type', 100), state: oneOf(f.state, ['waiting', 'ok', 'refused'] as const, 'file state') })),
      replies: many(x.replies, 'replies', 500, (r) => ({ at: time(r.at, 'at'), by: str(r.by, 'by'), text: str(r.text, 'reply', 50_000) })) };
  }
  async reply(which: string, text: string, key: string) { await this.call('POST', `help/${which}/reply`, { body: { text }, key }); }
  async setStatus(which: string, status: HelpStatus, key: string) { await this.call('POST', `help/${which}/status`, { body: { status }, key }); }
  /** The answer itself: it goes through in pieces and is never held here. */
  async file(which: string, file: string, range: string | undefined, signal: AbortSignal): Promise<Response> {
    const late = new AbortController(), t = setTimeout(() => late.abort(), 10_000);
    try {
      return await fetch(`${this.base}/v1/staff/help/${which}/files/${file}`, { redirect: 'error', signal: AbortSignal.any([signal, late.signal]), headers: { authorization: `Bearer ${this.token}`, 'x-request-id': this.requestId, 'accept-encoding': 'identity', ...(range ? { range } : {}) } });
    } catch { throw new OneError(0, 'file'); } finally { clearTimeout(t); }
  }

  /** Why there is no file. Only the beginning of the answer is read. */
  async refusal(res: Response): Promise<OneError> {
    if (res.status < 400) { await res.body?.cancel(); return new OneError(0, 'file'); }
    let n = 0; const parts: Uint8Array[] = [];
    try { for await (const p of res.body ?? []) { parts.push(p); if ((n += p.length) > 8192) break; } } catch { /* the status is enough */ }
    return problem(res.status, Buffer.concat(parts).toString('utf8'));
  }

  async people(q: string): Promise<Found[]> {
    return (await this.list(`people${query({ q })}`, (x) => ({ ...person(x), role: oneOf(x.role, ['student', 'teacher', 'club', 'moderator', 'admin'] as const, 'role'), secondFactor: flag(x.second_factor, 'second_factor') }))).items;
  }
  async moderator(who: string, on: boolean, code: string, key: string) { await this.call('POST', `people/${who}/moderator`, { body: { on, code }, key }); }

  async preview(target: Target, action: Action, amount: number | undefined, key: string): Promise<Preview> {
    const x = await this.call('POST', 'tokens/preview', { body: { target, action, ...(amount === undefined ? {} : { amount }) }, key });
    return { id: id(x.preview_id), people: num(x.people, 'people'), total: num(x.total, 'total'), sample: many(x.sample, 'sample', 5, (s) => ({ realName: str(s.real_name, 'real_name'), rollNo: maybe(s.roll_no, (v) => str(v, 'roll_no', 40)) })), expiresAt: time(x.expires_at, 'expires_at') };
  }
  async apply(preview: string, reason: string, code: string, key: string): Promise<string> { return id((await this.call('POST', 'tokens/apply', { body: { preview_id: preview, reason, code }, key })).job_id); }
  async job(which: string): Promise<Job> {
    const x = await this.call('GET', `tokens/jobs/${which}`);
    return { id: which, state: oneOf(x.state, ['waiting', 'running', 'done', 'failed'] as const, 'state'), done: num(x.done, 'done'), people: num(x.people, 'people'), tokens: num(x.tokens, 'tokens'), skipped: num(x.skipped, 'skipped') };
  }

  clubs(cursor?: string): Promise<List<ClubRequest>> {
    const n = (v: unknown) => maybe(v, (y) => num(y, 'wish'));
    return this.list(`clubs/requests${query({ cursor })}`, (x) => ({ id: id(x.id), kind: oneOf(x.kind, ['tokens', 'machine', 'hosting'] as const, 'kind'), club: person(obj(x.club, 'club')), amount: n(x.amount), cpu: n(x.cpu), memoryGb: n(x.memory_gb), diskGb: n(x.disk_gb), why: str(x.why, 'why', 5000), createdAt: time(x.created_at, 'created_at') }));
  }
  async apps(): Promise<AppRow[]> { return (await this.list('apps', (x) => ({ id: id(x.id), name: str(x.name, 'app name', 60), state: oneOf(x.state, APP_STATES, 'state'), hasAddress: flag(x.has_address, 'has_address') }))).items; }
  async setApp(which: string, state: AppState, key: string) { await this.call('POST', `apps/${which}`, { body: { state }, key }); }
  async decideClub(which: string, decision: 'yes' | 'no', text: string, code: string | undefined, key: string) { await this.call('POST', `clubs/requests/${which}/decision`, { body: { decision, text, ...(code ? { code } : {}) }, key }); }
}

export function query(q: Record<string, string | undefined>): string {
  const s = new URLSearchParams(Object.entries(q).filter((e): e is [string, string] => !!e[1])).toString();
  return s ? `?${s}` : '';
}
