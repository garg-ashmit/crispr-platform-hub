import { readFileSync } from 'node:fs';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { libTabs } from './app-pages.js';
import type { Auth, Found, Staff } from './auth.js';
import type { Config, StaffApp } from './config.js';
import { troublePage } from './pages.js';
import { esc, framePieces } from './view.js';

/**
 * The review pages of the Library inside the portal: courses, exam tabs, the pop-up with the arrow keys, warnings, cuts, and the OCR queue. They are made by the
 * Library and shown here under the same addresses (/moderate...), so there is one place to review and one set of rules. The Library gets the access token of the
 * moderator and checks every step again. These are the only pages of the portal with scripts, all from our own Library.
 */
const CSP = "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; connect-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob:; font-src 'self'; form-action 'self' ISSUER; base-uri 'none'; frame-ancestors 'none'";
const PAGE = /^\/moderate(\/(c\/[A-Za-z0-9%-]{1,20}|view|strip|link|queue|[0-9a-f-]{36}\/(panel|thumb|file|approve|reject|effort|back|undo|details|cuts|footer|state)))?$/;
const ASSET = /^(?:pdfjs\/)?[A-Za-z0-9][\w.-]{0,60}$/, MAX_HTML = 4 * 1024 * 1024;
const KEEP = ['content-type', 'content-length', 'content-range', 'accept-ranges', 'content-disposition', 'content-encoding', 'cache-control', 'etag', 'last-modified', 'vary'];

export interface ReviewKit { c: Config; auth: Auth; sid(req: FastifyRequest): string | undefined; html(reply: FastifyReply, status: number, page: string): FastifyReply; notFound(reply: FastifyReply): FastifyReply; signIn(reply: FastifyReply, o: { mustLogin?: boolean; back?: string; renew?: { sub: string; until: Date } }): Promise<FastifyReply> }

export function reviewPages(app: FastifyInstance, k: ReviewKit): void {
  const { c, auth } = k, csp = CSP.replace('ISSUER', new URL(c.issuer).origin), css = readFileSync(new URL('../public/assets/app.css', import.meta.url), 'utf8');
  // Our bar and the pages of the Library use some of the same class names. The style sheet of the bar counts only inside <div class="pframe">.
  const rules = css.slice(css.indexOf('/*FRAME*/') + 9, css.indexOf('/*END FRAME*/'));
  app.get('/assets/frame.css', async (_req, reply) => reply.type('text/css; charset=utf-8').header('cache-control', 'public, max-age=3600').send(`.pframe{display:contents;${ROOT}${rules}}`));
  const lib = (): StaffApp | undefined => c.apps.find((a) => a.id === 'content-portal');

  const ask = async (a: StaffApp, req: FastifyRequest, staff: Staff | undefined, stop: AbortSignal): Promise<Response> => fetch(a.api + req.url, {
    method: req.method, redirect: 'manual', signal: stop,
    headers: { ...(staff ? { authorization: `Bearer ${staff.accessToken}`, 'x-portal-csrf': staff.csrf } : {}), 'x-request-id': req.id, accept: String(req.headers.accept ?? '*/*'), 'accept-encoding': staff ? 'identity' : String(req.headers['accept-encoding'] ?? 'identity'),
      ...(typeof req.headers.range === 'string' && /^bytes=[\d, -]+$/.test(req.headers.range) ? { range: req.headers.range } : {}), ...(req.method === 'POST' ? { 'content-type': 'application/x-www-form-urlencoded' } : {}) },
    ...(req.method === 'POST' ? { body: (req.body as URLSearchParams).toString() } : {}),
  });
  const pass = (reply: FastifyReply, res: Response) => {
    reply.code(res.status);
    for (const h of KEEP) { const v = res.headers.get(h); if (v) reply.header(h, v); }
    return reply;
  };
  /** Programs and styles of the Library's review pages. Nobody has to be signed in for them, like for our own. */
  app.get('/assets/*', async (req, reply) => {
    const a = lib(), name = (req.params as { '*': string })['*'];
    if (!a || !ASSET.test(name)) return k.notFound(reply);
    try {
      const res = await fetch(`${a.api}/assets/${name}`, { redirect: 'error', signal: AbortSignal.timeout(10_000) });
      if (!res.ok) { await res.body?.cancel(); return k.notFound(reply); }
      const body = Buffer.from(await res.arrayBuffer());                                          // fetch has unpacked it
      return reply.type(res.headers.get('content-type') ?? 'application/octet-stream').header('cache-control', res.headers.get('cache-control') ?? 'public, max-age=3600').send(body);
    } catch { return reply.code(502).send(''); }
  });

  const page = async (req: FastifyRequest, reply: FastifyReply) => {
    const path = req.url.split('?')[0]!, script = !String(req.headers.accept ?? 'text/html').includes('text/html') || String(req.headers['sec-fetch-mode'] ?? 'navigate') !== 'navigate';
    if (!(PAGE.test(path) || /^\/items\/[0-9a-f-]{36}\/thumb$/.test(path)) || req.url.length > 2000) return k.notFound(reply);
    const found: Found = await auth.find(k.sid(req));
    if (found.state !== 'ok') {
      if (script || req.method === 'POST') return reply.code(401).header('cache-control', 'no-store').send({ code: 'renew', title: 'Your sign-in had to be renewed', detail: 'Reload the page and do it once more.' });
      return k.signIn(reply, found.state === 'renew' ? { renew: found, back: req.url } : { mustLogin: found.state === 'ended', back: req.url });
    }
    const { staff } = found, a = lib();
    if (!a) return k.html(reply, 503, troublePage(c, staff, '/', 'The Library is not connected to the portal yet.'));
    if (req.method === 'POST' && (!(req.body instanceof URLSearchParams) || req.body.get('csrf') !== staff.csrf)) return reply.code(403).send({ code: 'csrf', title: 'This page is too old', detail: 'Reload it and try again.' });
    const stop = new AbortController(), late = setTimeout(() => stop.abort(), 20_000); reply.raw.on('close', () => stop.abort());
    let res: Response;
    try { res = await ask(a, req, staff, stop.signal); } catch (e) {
      req.log.warn({ err: (e as Error).message.slice(0, 100) }, 'the Library gave no answer');
      return script ? reply.code(502).send({ title: 'The Library does not answer', detail: 'Please try again in a moment.' }) : k.html(reply, 502, troublePage(c, staff, path, 'The Library does not answer. Please try again in a moment.'));
    } finally { clearTimeout(late); }
    if (req.method === 'POST') req.log.info({ sub: staff.sub, what: path.split('/').at(-1), status: res.status }, 'asked the Library');
    const to = res.headers.get('location');
    if (res.status >= 300 && res.status < 400 && to) return /^\/moderate\b/.test(to) ? reply.redirect(to, 303) : k.notFound(reply);
    const type = res.headers.get('content-type') ?? '';
    if (!/^text\/html/.test(type)) { pass(reply, res).header('content-security-policy', "default-src 'none'; sandbox").header('x-content-type-options', 'nosniff'); return res.body ? reply.send(Buffer.from(await res.arrayBuffer())) : reply.send(); }
    const text = await res.text(); if (text.length > MAX_HTML) return k.html(reply, 502, troublePage(c, staff, path, 'The Library gave an answer that is too long.'));
    // A published file is opened in the Library itself: its page is for everybody.
    let body = text.replaceAll('href="/items/', `href="${esc(a.url)}/items/`);
    if (body.includes('<!--portal:top-->')) {
      const f = framePieces(c, staff, '/moderate');
      body = body.replace('<!--portal:head-->', () => '<link rel="stylesheet" href="/assets/frame.css">').replace('<!--portal:top-->', () => `<div class="pframe">${f.top}</div>`).replace('<!--portal:tabs-->', () => `<div class="pframe">${path === '/moderate/view' ? '' : libTabs('/moderate')}</div>`).replace('<!--portal:bottom-->', () => `<div class="pframe">${f.bottom}</div>`).replace('<!--portal:until-->', () => String(staff.until.getTime()));
    } else if (!script && !/\/(panel|strip)$/.test(path)) return k.html(reply, res.status, troublePage(c, staff, path, res.status === 401 || res.status === 403 ? 'The Library did not accept your sign-in.' : 'This version of the Library cannot show its review pages here yet.'));
    return reply.code(res.status).header('content-security-policy', csp).header('cache-control', 'no-store').type('text/html; charset=utf-8').send(body);
  };
  for (const url of ['/moderate', '/moderate/*']) { app.get(url, page); app.post(url, page); }
  app.get('/items/:id/thumb', page);          // the copy that is published already, next to the new ones
}
const ROOT = '--ink:#2B2B2B;--ink2:#4A4A4A;--muted:#5B6363;--line:#E3E6E6;--bg:#F6F8F8;--soft:#ECF2F1;--primary:#1FAE98;--on-primary:#0D1B1D;--dark:#137A69;--hover:#0F5F52;--night:#0D1B1D;--mint:#C8EDE6;--mint-ink:#0A4339;';
