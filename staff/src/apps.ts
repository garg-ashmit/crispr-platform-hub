import type { StaffApp } from './config.js';
import { ask, flag, maybe, many, num, obj, oneOf, str, time, type Raw } from './one.js';

/** The Library and Rentals, the side that asks. They check every call again; nothing of them is kept here. */
export interface Offering { programme: string; semester: number }
export interface Course { code: string; title: string; aliases: string; credits: number | null; retired: boolean; offerings: Offering[]; papers: number; material: number; waiting: number }
export interface Proposed { code: string; name: string; files: number; oldest: Date }
export interface Library {
  courses: { code: string; title: string; waiting: number; papers: number; oldest: Date; href: string }[];
  reading: { id: string; title: string; course: string; pages: number; minutes: number; thumb: boolean }[];
  undo: { id: string; title: string; effort: boolean; reason: string; until: Date }[]; links: number; proposed: number;
}
export interface PublishedFile { id: string; title: string; course: string; paper: boolean; exam: string | null; year: number; pages: number | null }
export interface Change { at: Date; action: string; detail: Raw }

abstract class Side {
  constructor(protected app: StaffApp, private token: string, private requestId: string) {}
  protected call(method: 'GET' | 'POST' | 'PATCH', path: string, body?: unknown): Promise<Raw> { return ask(`${this.app.api}/v1/${path}`, method, { token: this.token, requestId: this.requestId, app: this.app.name, ...(body === undefined ? {} : { body }) }); }
  /** A path inside the app, nothing else. */
  protected href(path: unknown): string { const p = str(path, 'path'); const u = new URL(p, this.app.url); return /^\/(?![/\\])/.test(p) && u.origin === this.app.url ? u.toString() : this.app.url; }
  protected raw(path: string): Promise<Response> { return fetch(`${this.app.api}/v1/${path}`, { redirect: 'error', signal: AbortSignal.timeout(5000), headers: { authorization: `Bearer ${this.token}`, 'x-request-id': this.requestId } }); }
}

const course = (x: Raw): Course => ({ code: str(x.code, 'code', 12), title: str(x.title, 'title'), aliases: str(x.aliases, 'aliases'), credits: maybe(x.credits, (v) => num(v, 'credits')), retired: flag(x.retired, 'retired'),
  offerings: many(x.offerings, 'offerings', 80, (o) => ({ programme: str(o.programme, 'programme', 8), semester: num(o.semester, 'semester') })), papers: num(x.papers, 'papers'), material: num(x.material, 'material'), waiting: num(x.waiting, 'waiting') });
export class LibrarySide extends Side {
  async overview(): Promise<Library> {
    const x = await this.call('GET', 'moderation/library');
    return {
      courses: many(x.courses, 'courses', 500, (c) => ({ code: str(c.code, 'code', 40), title: str(c.title, 'title'), waiting: num(c.waiting, 'waiting'), papers: num(c.papers, 'papers'), oldest: time(c.oldest_at, 'oldest_at'), href: this.href(c.path) })),
      reading: many(x.reading, 'reading', 200, (r) => ({ id: str(r.id, 'id', 64), title: str(r.title, 'title'), course: str(r.course, 'course', 40), pages: num(r.pages, 'pages'), minutes: num(r.minutes, 'minutes'), thumb: flag(r.thumb, 'thumb') })),
      undo: many(x.undo, 'undo', 50, (u) => ({ id: str(u.id, 'id', 64), title: str(u.title, 'title'), effort: flag(u.effort, 'effort'), reason: str(u.reason ?? '', 'reason', 1000), until: time(u.until, 'until') })),
      links: num(x.links, 'links'), proposed: num(x.proposed, 'proposed'),
    };
  }
  get reviewUrl() { return this.href('/moderate'); }
  async order(ids: string[]) { await this.call('POST', 'moderation/library/queue', { ids }); }
  async remove(id: string, reason: string) { await this.call('POST', `moderation/library/queue/${id}/remove`, { reason }); }
  async undo(id: string) { await this.call('POST', `moderation/library/queue/${id}/undo`); }
  thumb(id: string) { return this.raw(`moderation/library/files/${id}/thumb`); }
  async courses(q: string, show: string): Promise<{ items: Course[]; proposed: Proposed[]; programmes: Record<string, string> }> {
    const x = await this.call('GET', `moderation/library/courses?${new URLSearchParams({ q, show })}`), p = obj(x.programmes, 'programmes');
    return { items: many(x.items, 'items', 500, course), proposed: many(x.proposed, 'proposed', 100, (c) => ({ code: str(c.code, 'code', 40), name: str(c.name, 'name'), files: num(c.files, 'files'), oldest: time(c.oldest, 'oldest') })),
      programmes: Object.fromEntries(Object.entries(p).slice(0, 20).map(([k, v]) => [str(k, 'programme', 8), str(v, 'programme name', 60)])) };
  }
  async add(c: object) { return course(await this.call('POST', 'moderation/library/courses', c)); }
  async change(code: string, c: object) { return course(await this.call('PATCH', `moderation/library/courses/${encodeURIComponent(code)}`, c)); }
  async join(code: string, into: string): Promise<number> { return num((await this.call('POST', `moderation/library/courses/${encodeURIComponent(code)}/join`, { into })).files, 'files'); }
  async files(q: string, of: string): Promise<PublishedFile[]> {
    return many((await this.call('GET', `moderation/library/files?${new URLSearchParams({ q, course: of })}`)).items, 'items', 100, (f) => ({ id: str(f.id, 'id', 64), title: str(f.title, 'title'), course: str(f.course, 'course', 40), paper: f.type === 'pyq', exam: maybe(f.exam_type, (v) => str(v, 'exam', 40)), year: num(f.year, 'year'), pages: maybe(f.pages, (v) => num(v, 'pages')) }));
  }
  async move(id: string, to: { course: string; exam?: string; year: number }) { await this.call('PATCH', `moderation/library/files/${id}`, to); }
  fileUrl(id: string) { return this.href(`/items/${id}`); }
  async changes(): Promise<Change[]> { return many((await this.call('GET', 'moderation/library/changes')).items, 'items', 100, (c) => ({ at: time(c.at, 'at'), action: str(c.action, 'action', 40), detail: obj(c.detail, 'detail') })); }
}

export interface Listing { id: string; game: boolean; title: string; maker: string; description: string; category: string; players: string; systems: string; howTo: string; source: string; address: string; files: { name: string; bytes: number }[]; at: Date; href: string }
export interface Rental { id: string; label: string; backend: string; plan: string; state: string; ownerSub: string; owner: string; locked: boolean; at: Date; why: string; problem: { text: string; since: Date } | null; can: string[] }
export interface Report { id: string; category: string; target: string; detail: string; at: Date; resolution: string; rental: { id: string; label: string; state: string } | null }
export interface Plan { slug: string; backend: string; name: string; active: boolean; tokens: number; hours: number | null; cpu: number; memory: number; storage: number; database: number }
export interface Settings { plans: Plan[]; services: { backend: string; places: number | null; paidOnly: number }[]; limits: Record<string, number> }
export interface Switch { scope: string; name: string; paused: boolean; reason: string; since: Date | null; allowed: number }
const text = (v: unknown, w: string, max = 5000) => str(v ?? '', w, max);
export class RentalSide extends Side {
  async listings(): Promise<Listing[]> {
    return many((await this.call('GET', 'moderation/listings')).items, 'items', 100, (l) => ({ id: str(l.id, 'id', 64), game: l.kind === 'game', title: str(l.title, 'title'), maker: text(l.maker, 'maker'), description: text(l.description, 'description'), category: text(l.category, 'category'), players: text(l.players, 'players'),
      systems: text(l.systems, 'systems'), howTo: text(l.how_to_run, 'how_to_run'), source: text(l.source_url, 'source_url'), address: str(l.address, 'address'), files: many(l.files, 'files', 20, (f) => ({ name: str(f.name, 'name'), bytes: num(f.bytes, 'bytes') })), at: time(l.created_at, 'created_at'), href: this.href(l.path) }));
  }
  async decide(id: string, ok: boolean, reason: string) { await this.call('POST', `moderation/listings/${id}`, { decision: ok ? 'approve' : 'refuse', ...(ok ? {} : { reason }) }); }
  async running(f: { state?: string; owner?: string; backend?: string; problems?: string }): Promise<{ items: Rental[]; problems: number }> {
    const x = await this.call('GET', `admin/rentals?${new URLSearchParams(Object.entries(f).filter((e): e is [string, string] => !!e[1]))}`);
    return { problems: num(x.problems, 'problems'), items: many(x.items, 'items', 200, (r) => ({ id: str(r.id, 'id', 64), label: str(r.label, 'label'), backend: str(r.backend, 'backend', 40), plan: text(r.plan, 'plan'), state: str(r.state, 'state', 40), ownerSub: str(r.owner_sub, 'owner_sub', 64), owner: text(r.owner, 'owner'), locked: flag(r.locked, 'locked'),
      at: time(r.created_at, 'created_at'), why: text(r.why_stopped, 'why_stopped'), problem: maybe(r.problem, (p) => { const o = obj(p, 'problem'); return { text: str(o.text, 'problem'), since: time(o.since, 'since') }; }), can: Array.isArray(r.can) ? r.can.map((c) => oneOf(c, ['stop', 'unlock', 'delete'] as const, 'can')) : [] })) };
  }
  async act(id: string, what: 'stop' | 'unlock' | 'delete', reason: string) { await this.call('POST', `admin/rentals/${id}/${what}`, { reason }); }
  async reports(state: string): Promise<Report[]> {
    return many((await this.call('GET', `admin/reports?state=${state}`)).items, 'items', 200, (r) => ({ id: str(r.id, 'id', 64), category: str(r.category, 'category', 40), target: str(r.target, 'target', 500), detail: str(r.detail, 'detail', 4000), at: time(r.created_at, 'created_at'), resolution: text(r.resolution, 'resolution'),
      rental: maybe(r.rental, (v) => { const o = obj(v, 'rental'); return { id: str(o.id, 'id', 64), label: text(o.label, 'label'), state: text(o.state, 'state') }; }) }));
  }
  async close(id: string, what: 'stop' | 'resolve' | 'dismiss', note: string) { await this.call('POST', `admin/reports/${id}`, { do: what, note }); }
  async settings(): Promise<Settings> {
    const x = await this.call('GET', 'admin/settings'), l = obj(x.limits, 'limits');
    return { plans: many(x.plans, 'plans', 60, (p) => ({ slug: str(p.slug, 'slug', 60), backend: str(p.backend, 'backend', 40), name: str(p.name, 'name'), active: flag(p.active, 'active'), tokens: num(p.tokens_per_week, 'tokens'), hours: maybe(p.weekly_hours, (v) => num(v, 'hours')), cpu: num(p.cpu_millicores, 'cpu'), memory: num(p.memory_mib, 'memory'), storage: num(p.storage_gib, 'storage'), database: num(p.database_mib, 'database') })),
      services: many(x.services, 'services', 20, (s) => ({ backend: str(s.backend, 'backend', 40), places: maybe(s.places, (v) => num(v, 'places')), paidOnly: num(s.paid_only, 'paid_only') })), limits: Object.fromEntries(Object.entries(l).slice(0, 20).map(([k, v]) => [k, num(v, k)])) };
  }
  async plan(slug: string, b: object) { await this.call('PATCH', `admin/plans/${slug}`, b); }
  async places(backend: string, b: object) { await this.call('PATCH', `admin/services/${backend}`, b); }
  async limits(b: object) { await this.call('PATCH', 'admin/limits', b); }
  async switches(): Promise<Switch[]> { return many((await this.call('GET', 'admin/controls')).items, 'items', 20, (c) => ({ scope: str(c.scope, 'scope', 40), name: str(c.name, 'name'), paused: flag(c.paused, 'paused'), reason: text(c.reason, 'reason'), since: maybe(c.since, (v) => time(v, 'since')), allowed: num(c.allowed, 'allowed') })); }
  async turn(scope: string, what: 'open' | 'pause' | 'stop', reason: string) { await this.call('POST', 'admin/controls', { scope, do: what, reason }); }
}
