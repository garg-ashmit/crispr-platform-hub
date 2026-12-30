import type { StaffApp } from './config.js';

/** The moderation contract (README.md), the side that asks. An answer is taken whole or not at all: a wrong number is worse than "not reachable". */
export interface Item { app: string; label: string; waiting: number; oldest: Date | null; href: string }
export type Answer = { app: StaffApp; items: Item[] } | { app: StaffApp; items: null; why: string };

const MAX_BYTES = 64 * 1024;

async function body(res: Response): Promise<string> {
  let n = 0; const parts: Uint8Array[] = [];
  for await (const p of res.body ?? []) { n += p.length; if (n > MAX_BYTES) throw new Error('answer too long'); parts.push(p); }
  return Buffer.concat(parts).toString('utf8');
}

export function read(app: StaffApp, text: string): Item[] {
  const v = JSON.parse(text) as { app?: unknown; items?: unknown };
  if (v?.app !== app.id) throw new Error('another app answers');
  if (!Array.isArray(v.items) || v.items.length > 20) throw new Error('no list of items');
  return v.items.map((i: Record<string, unknown>): Item => {
    const { label, waiting, oldest_at: at, path } = i ?? {};
    if (typeof label !== 'string' || !label.trim() || label.length > 60) throw new Error('bad label');
    if (typeof waiting !== 'number' || !Number.isInteger(waiting) || waiting < 0 || waiting > 1_000_000) throw new Error('bad number');
    let oldest: Date | null = null;
    if (at !== null) {
      if (typeof at !== 'string' || !/^\d{4}-\d\d-\d\dT[\d:.]+(Z|[+-]\d\d:\d\d)$/.test(at) || Number.isNaN(Date.parse(at))) throw new Error('bad time');
      oldest = new Date(at);
    }
    const own = typeof i.kind === 'string' && app.own && Object.hasOwn(app.own, i.kind) ? app.own[i.kind] : undefined;
    if (own) return { app: app.name, label: label.replace(/\s+/g, ' ').trim(), waiting, oldest, href: own };
    // A path inside the app, nothing else: the address in front of it is ours, from the settings.
    if (typeof path !== 'string' || path.length > 300 || !/^\/(?![/\\])[\w\-./~%?=&]*$/.test(path)) throw new Error('bad path');
    const href = new URL(path, app.url);
    if (href.origin !== app.url) throw new Error('path leads away');
    return { app: app.name, label: label.replace(/\s+/g, ' ').trim(), waiting, oldest, href: href.toString() };
  });
}

async function ask(app: StaffApp, token: string, timeoutMs: number, requestId: string): Promise<Answer> {
  try {
    const res = await fetch(`${app.api}/v1/moderation/summary`, {
      headers: { authorization: `Bearer ${token}`, accept: 'application/json', 'x-request-id': requestId },
      signal: AbortSignal.timeout(timeoutMs), redirect: 'error',                               // the token never follows a redirect; the time covers the body too
    });
    if (res.status !== 200) { await res.body?.cancel(); throw new Error(`HTTP ${res.status}`); }
    return { app, items: read(app, await body(res)) };
  } catch (e) {
    const err = e as Error & { cause?: { code?: string } };
    return { app, items: null, why: err.name === 'TimeoutError' ? 'timeout' : (err.cause?.code ?? (err instanceof SyntaxError ? 'not JSON' : err.message)).slice(0, 80) };
  }
}

/** All apps at the same time, each with the token of the person who looks. */
export const askAll = (apps: StaffApp[], admin: boolean, token: string, timeoutMs: number, requestId: string): Promise<Answer[]> =>
  Promise.all(apps.filter((a) => admin || !a.adminsOnly).map((a) => ask(a, token, timeoutMs, requestId)));

/** What waits longest first; unknown age after it, but never hidden. */
export function order(items: Item[]): Item[] {
  return items.filter((i) => i.waiting > 0).sort((a, b) => (a.oldest?.getTime() ?? Infinity) - (b.oldest?.getTime() ?? Infinity) || b.waiting - a.waiting || a.label.localeCompare(b.label));
}

export function age(oldest: Date | null, now: Date): string {
  if (!oldest) return 'unknown';
  const min = Math.floor((now.getTime() - oldest.getTime()) / 60_000);
  const say = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;
  if (min < 1) return 'just now';
  if (min < 60) return say(min, 'minute');
  return min < 1440 ? say(Math.floor(min / 60), 'hour') : say(Math.floor(min / 1440), 'day');
}
