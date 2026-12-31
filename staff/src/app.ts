import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import Fastify, { LogController, type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import type { Pool } from 'pg';
import { collectDefaultMetrics, Counter, Registry } from 'prom-client';
import { Auth, SignInError } from './auth.js';
import type { Config } from './config.js';
import { messagePage, notFoundPage, waitingPage } from './view.js';
import { askAll } from './waiting.js';
import { reviewPages } from './review.js';
import { staffPages } from './routes.js';

const ASSETS: Record<string, string> = { 'app.css': 'text/css; charset=utf-8', 'logo.png': 'image/png', 'logo-on-dark.png': 'image/png', 'system.svg': 'image/svg+xml', 'release.svg': 'image/svg+xml', 'montserrat.woff2': 'font/woff2' };

export function buildApp(c: Config, pool: Pool, o: { log?: { write(line: string): void } | false } = {}): FastifyInstance {
  const app = Fastify({
    bodyLimit: 64 * 1024, logController: new LogController({ requestIdLogLabel: 'request_id' }), requestTimeout: 15_000, forceCloseConnections: true,
    genReqId: (req) => { const v = req.headers['x-request-id']; return typeof v === 'string' && /^[\w-]{8,64}$/.test(v) ? v : randomUUID(); },
    logger: o.log === false ? false : {
      level: c.logLevel, base: { service: c.service }, messageKey: 'msg', timestamp: () => `,"ts":"${new Date().toISOString()}"`, formatters: { level: (level) => ({ level }) }, ...(o.log ? { stream: o.log } : {}),
      serializers: { req: (r: FastifyRequest) => ({ method: r.method, path: r.url.split('?')[0]!.slice(0, 200) }), err: (e: Error) => ({ type: e.name, message: e.message, stack: e.stack ?? '' }) },   // never the query: it holds the sign-in code
    },
  });
  const auth = new Auth(pool, c);
  const registry = new Registry(); collectDefaultMetrics({ register: registry });
  const answers = new Counter({ name: 'staff_app_answers_total', help: 'Answers of the apps', labelNames: ['app', 'result'] as const, registers: [registry] });
  const signIns = new Counter({ name: 'staff_sign_ins_total', help: 'Ends of sign-ins', labelNames: ['result'] as const, registers: [registry] });

  const secure = c.publicUrl.startsWith('https://'), SID = secure ? '__Host-staff' : 'staff', flowName = (state: string) => `${SID}-flow-${state.slice(0, 12)}`;     // one per sign-in: two tabs do not disturb each other
  const cookie = (name: string, value: string, age?: number) => `${name}=${value}; Path=/; HttpOnly; SameSite=Lax${secure ? '; Secure' : ''}${age === undefined ? '' : `; Max-Age=${age}`}`;
  const cookies = (req: FastifyRequest): Record<string, string> => Object.fromEntries((req.headers.cookie ?? '').split(';').map((p) => p.trim().split('=')).filter((p) => p.length === 2) as [string, string][]);
  const html = (reply: FastifyReply, status: number, page: string) => reply.code(status).type('text/html; charset=utf-8').send(page);
  const notFound = (reply: FastifyReply) => html(reply, 404, notFoundPage(c));

  const csp = `default-src 'none'; style-src 'self'; img-src 'self'; media-src 'self'; font-src 'self'; form-action 'self' ${new URL(c.issuer).origin}; base-uri 'none'; frame-ancestors 'none'`;
  app.addHook('onRequest', async (req, reply) => {
    reply.headers({ 'content-security-policy': csp, 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'cache-control': 'no-store', 'x-request-id': req.id, 'cross-origin-opener-policy': 'same-origin', 'permissions-policy': 'camera=(), microphone=(), geolocation=()' });
    if (secure) reply.header('strict-transport-security', 'max-age=31536000');
  });
  app.addContentTypeParser('application/x-www-form-urlencoded', { parseAs: 'string' }, (_req, body, done) => done(null, new URLSearchParams(body as string)));
  app.setNotFoundHandler((_req, reply) => notFound(reply));
  app.setErrorHandler((err: Error & { statusCode?: number }, req, reply) => {
    if (err instanceof SignInError) {
      signIns.inc({ result: err.kind }); req.log.warn({ reason: err.message }, 'sign-in ended without a session');
      return html(reply, err.kind === 'unavailable' ? 503 : 400, messagePage(c, err.kind));
    }
    if (err.statusCode && err.statusCode < 500) return html(reply, err.statusCode, messagePage(c, 'error'));
    req.log.error({ err }, 'request failed');
    return html(reply, 500, messagePage(c, 'error'));
  });

  // For the machine and the monitoring, not for browsers: what came through the gate carries X-Forwarded-For.
  const inside = (req: FastifyRequest) => req.headers['x-forwarded-for'] === undefined;
  app.get('/healthz', async () => ({ status: 'ok' }));
  app.get('/readyz', async (req, reply) => {
    if (!inside(req)) return notFound(reply);
    try { await pool.query('SELECT 1 FROM sessions LIMIT 1'); return { status: 'ready' }; } catch { return reply.code(503).send({ status: 'database not reachable' }); }
  });
  app.get('/metrics', async (req, reply) => (inside(req) ? reply.type(registry.contentType).send(await registry.metrics()) : notFound(reply)));
  for (const [name, type] of Object.entries(ASSETS)) {
    const file = readFileSync(new URL(`../public/assets/${name}`, import.meta.url));
    app.get(`/assets/${name}`, async (_req, reply) => reply.type(type).header('cache-control', 'public, max-age=3600').send(file));
  }

  app.get('/', async (req, reply) => {
    const sid = cookies(req)[SID], found = await auth.find(sid);
    if (found.state !== 'ok') {
      const { url, state, flow } = await auth.begin(found.state === 'renew' ? { renew: found } : { mustLogin: found.state === 'ended' });
      return reply.header('set-cookie', cookie(flowName(state), flow, 900)).redirect(url, 303);
    }
    const { staff } = found, now = new Date();
    const got = await askAll([c.one, ...c.apps], staff.admin, staff.accessToken, c.appTimeoutMs, req.id);
    for (const a of got) {
      answers.inc({ app: a.app.id, result: a.items ? 'ok' : 'not_reachable' });
      if (!a.items) req.log.warn({ app: a.app.id, reason: a.why }, 'an app gave no usable answer');
    }
    req.log.info({ sub: staff.sub }, 'page Waiting');
    return html(reply, 200, waitingPage(c, staff, got, now));
  });

  app.get('/callback', async (req, reply) => {
    const q = req.query as Record<string, unknown>, jar = cookies(req);
    if (typeof q.code !== 'string' || typeof q.state !== 'string' || !/^[\w-]{43}$/.test(q.state)) throw new SignInError(q.error === 'access_denied' ? 'expired' : 'failed', `no code (${String(q.error ?? 'none').slice(0, 40)})`);
    const drop = cookie(flowName(q.state), '', 0);
    const session = await auth.finish(q.code, q.state, jar[flowName(q.state)], jar[SID]);
    if (!session) {
      signIns.inc({ result: 'not_staff' });
      return notFound(reply.header('set-cookie', [drop, cookie(SID, '', 0)]));
    }
    signIns.inc({ result: 'ok' }); req.log.info({ sub: session.sub }, 'signed in');
    return reply.header('set-cookie', [drop, cookie(SID, session.id)]).redirect(session.back, 303);
  });

  app.post('/logout', async (req, reply) => {
    const sid = cookies(req)[SID], csrf = req.body instanceof URLSearchParams ? req.body.get('csrf') : null;
    const to = sid && csrf ? await auth.signOut(sid, csrf) : undefined;
    if (!to) return html(reply, 403, messagePage(c, 'error'));
    return reply.header('set-cookie', cookie(SID, '', 0)).redirect(to, 303);
  });

  const signInAgain = async (reply: FastifyReply, o: Parameters<typeof auth.begin>[0]) => { const { url, state, flow } = await auth.begin(o); return reply.header('set-cookie', cookie(flowName(state), flow, 900)).redirect(url, 303); };
  reviewPages(app, { c, auth, html, notFound, sid: (req) => cookies(req)[SID], signIn: signInAgain });
  staffPages(app, {
    c, auth, html, notFound, sid: (req) => cookies(req)[SID], jar: cookies, noteCookie: `${SID}-note`, cookie,
    signIn: signInAgain,
    ended: (reply) => html(reply.header('set-cookie', cookie(SID, '', 0)), 401, messagePage(c, 'refused')),
  });
  return app;
}
