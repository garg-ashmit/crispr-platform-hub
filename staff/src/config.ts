/** Settings, only from the environment. A real address refuses everything that belongs to a laptop. */
export interface StaffApp {
  /** the name the app gives itself in its answer */
  id: string;
  name: string;
  /** what browsers open */
  url: string;
  /** where this server asks it */
  api: string;
  adminsOnly: boolean;
  /** kinds whose page is in THIS app (only Crispr One: people, tokens and help requests are its own, the pages are here) */
  own?: Record<string, string>;
}

export interface Config {
  service: string;
  production: boolean;
  port: number;
  logLevel: string;
  databaseUrl: string;
  publicUrl: string;
  issuer: string;
  /** where this SERVER reaches Crispr One (another machine) */
  identityUrl: string | undefined;
  /** the staff API of Crispr One (README.md) */
  one: StaffApp;
  clientId: string;
  sessionSecret: string;
  sessionHours: number;
  idleMinutes: number;
  apps: StaffApp[];
  appTimeoutMs: number;
  /** waiting longer than this is shown in colour */
  lateHours: number;
  timeZone: string;
  notice: string | undefined;
  /** footer: "Created by ..." and "Star the repo"; empty: not shown */
  createdBy: string | undefined;
  repoUrl: string | undefined;
}

const LOCAL = ['localhost', '127.0.0.1', '[::1]'];
const isLocal = (host: string) => LOCAL.includes(host) || host.endsWith('.localhost');
const need = (env: NodeJS.ProcessEnv, k: string): string => { const v = env[k]; if (!v) throw new Error(`missing environment variable ${k}`); return v; };

function base(v: unknown, what: string): string {
  let u: URL;
  try { u = new URL(String(v)); } catch { throw new Error(`${what} must be an http(s) address`); }
  if (!/^https?:$/.test(u.protocol) || u.username || u.search || u.hash || u.pathname !== '/') throw new Error(`${what} must be an http(s) address without a path`);
  return u.origin;
}
function whole(env: NodeJS.ProcessEnv, k: string, d: number, min: number, max: number): number {
  const n = env[k] ? Number(env[k]) : d;
  if (!Number.isInteger(n) || n < min || n > max) throw new Error(`${k} must be a whole number from ${min} to ${max}`);
  return n;
}

/** APPS='[{"id":"content-portal","name":"Content Portal","url":"https://library.example","api":"http://10.0.0.1:18100"}, {..., "admins_only":true}]' */
/** What of other apps is decided on pages of this one. */
const OWN: Record<string, Record<string, string>> = { 'content-portal': { uploads: '/moderate', links: '/moderate' }, 'rental-service': { listings: '/rentals', problems: '/rentals/running?problems=1' }, authbahn: { sites: '/authbahn' } };

export function parseApps(raw: string | undefined): StaffApp[] {
  if (!raw) return [];
  let v: unknown;
  try { v = JSON.parse(raw); } catch { throw new Error('APPS is not valid JSON'); }
  if (!Array.isArray(v) || v.length > 30) throw new Error('APPS must be a list');
  const apps = v.map((a: Record<string, unknown>, i): StaffApp => {
    const id = a?.id, name = a?.name;
    if (typeof id !== 'string' || !/^[a-z0-9-]{1,40}$/.test(id)) throw new Error(`APPS[${i}].id must be a short name in small letters`);
    if (typeof name !== 'string' || !name.trim() || name.length > 40) throw new Error(`APPS[${i}].name is missing or too long`);
    if (a.admins_only !== undefined && typeof a.admins_only !== 'boolean') throw new Error(`APPS[${i}].admins_only must be true or false`);
    return { id, name: name.trim(), url: base(a.url, `APPS[${i}].url`), api: base(a.api, `APPS[${i}].api`), adminsOnly: a.admins_only === true, ...(OWN[id] ? { own: OWN[id] } : {}) };
  });
  if (new Set(apps.map((a) => a.id)).size !== apps.length) throw new Error('APPS names an app twice');
  return apps;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const publicUrl = base(env.PUBLIC_URL || 'http://localhost:18700', 'PUBLIC_URL');
  const issuer = need(env, 'OIDC_ISSUER').replace(/\/$/, '');
  const production = (env.ENV_NAME || 'dev') !== 'dev' || !isLocal(new URL(publicUrl).hostname);
  const identityUrl = env.IDENTITY_URL ? base(env.IDENTITY_URL, 'IDENTITY_URL') : undefined;
  const c: Config = {
    service: 'staff-hub', production, port: whole(env, 'PORT', 3000, 1, 65535), logLevel: env.LOG_LEVEL || 'info',
    databaseUrl: need(env, 'DATABASE_URL'), publicUrl, issuer,
    identityUrl,
    one: {
      id: 'crisper-one', name: 'Crispr One', url: new URL(issuer).origin, adminsOnly: false, own: { accounts: '/accounts', help: '/help', clubs: '/clubs' },
      api: env.CRISPER_ONE_API_URL ? base(env.CRISPER_ONE_API_URL, 'CRISPER_ONE_API_URL') : identityUrl ?? new URL(issuer).origin,
    },
    clientId: env.OIDC_CLIENT_ID || 'staff-hub',
    sessionSecret: need(env, 'SESSION_SECRET'),
    sessionHours: whole(env, 'SESSION_HOURS', 8, 1, 8), idleMinutes: whole(env, 'IDLE_MINUTES', 30, 1, 30),
    apps: parseApps(env.APPS), appTimeoutMs: whole(env, 'APP_TIMEOUT_MS', 2000, 100, 2500), lateHours: whole(env, 'LATE_HOURS', 48, 1, 1000),
    timeZone: env.DISPLAY_TZ || 'UTC', notice: env.NOTICE?.trim() || undefined,
    createdBy: env.CREATED_BY?.trim().slice(0, 60) || undefined, repoUrl: env.REPO_URL?.trim() || undefined,
  };
  if (c.sessionSecret.length < 32) throw new Error('SESSION_SECRET must be at least 32 characters');
  if (c.repoUrl && !/^https:\/\/[\w.-]+(\/[\w./-]*)?$/.test(c.repoUrl)) throw new Error('REPO_URL must be an https address');
  if (c.apps.some((a) => a.id === c.one.id)) throw new Error('APPS must not name crisper-one: it is always asked, at CRISPER_ONE_API_URL');
  new Intl.DateTimeFormat('en', { timeZone: c.timeZone });
  if (production) {
    const bad: string[] = [];
    const real = (v: string) => { const u = new URL(v); return u.protocol === 'https:' && !isLocal(u.hostname); };
    if (!env.ENV_NAME || env.ENV_NAME === 'dev') bad.push('ENV_NAME must be set, and not to dev');
    if (!real(publicUrl)) bad.push('PUBLIC_URL must be an https address');
    if (!real(issuer)) bad.push('OIDC_ISSUER must be the https address of Crispr One (no stand-in login)');
    if (!c.identityUrl) bad.push('IDENTITY_URL is required (where this server reaches Crispr One)');
    if (!c.apps.length) bad.push('APPS is required');
    for (const a of c.apps) if (!real(a.url)) bad.push(`APPS: the url of ${a.id} must be an https address`);
    if (bad.length) throw new Error(`refusing to start outside development:\n  - ${bad.join('\n  - ')}`);
  }
  return c;
}
