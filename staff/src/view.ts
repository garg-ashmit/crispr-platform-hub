import type { Staff } from './auth.js';
import type { Config } from './config.js';
import { age, order, type Answer } from './waiting.js';

/** Everything that is not our own text goes through this. */
export const esc = (v: unknown): string => String(v).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const PAGES: [href: string, name: string, adminsOnly: boolean][] = [['/', 'Waiting', false], ['/accounts', 'Accounts', false], ['/help', 'Help', false], ['/people', 'People', true], ['/tokens', 'Tokens', true], ['/clubs', 'Clubs', true], ['/apps', 'Apps', true]];

export function frame(c: Config, title: string, main: string, staff?: Staff, at = ''): string {
  const initials = staff?.name.split(/\s+/).filter(Boolean).map((w) => [...w][0]!).slice(0, 2).join('').toUpperCase();
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${esc(title)} · Staff</title>
<link rel="icon" href="/assets/logo.png"><link rel="stylesheet" href="/assets/app.css"></head><body>
<a class="skip" href="#main">To the content</a><header class="top"><span class="brand"><img src="/assets/logo.png" alt="" width="15" height="32">STAFF</span>${staff ? `<nav class="nav" aria-label="Pages">${PAGES.filter((p) => staff.admin || !p[2]).map(([href, name]) => `<a href="${href}"${href === at ? ' class="on" aria-current="page"' : ''}>${name}</a>`).join('')}</nav>
<div class="who">${initials ? `<span class="avatar" aria-hidden="true">${esc(initials)}</span>` : ''}<span class="pill">${staff.admin ? 'Admin' : 'Moderator'}</span><form method="post" action="/logout"><input type="hidden" name="csrf" value="${esc(staff.csrf)}"><button class="linkbtn">Sign out</button></form></div>` : ''}</header>
${c.notice ? `<p class="band" role="note">${esc(c.notice)}</p>` : ''}<main id="main">${main}</main>
<footer class="foot">${staff ? `<a href="${esc(new URL(c.issuer).origin)}/">Crispr One</a>` : ''}${c.createdBy ? `<span>Created by ${esc(c.createdBy)}</span>` : ''}${c.repoUrl ? `<a href="${esc(c.repoUrl)}" rel="noreferrer">Star the repo</a>` : ''}</footer></body></html>`;
}

export function waitingPage(c: Config, staff: Staff, answers: Answer[], now: Date): string {
  const items = answers.flatMap((a) => a.items ?? []), rows = order(items), quiet = items.filter((i) => i.waiting === 0);
  const off = answers.filter((a) => a.items === null), total = rows.reduce((n, i) => n + i.waiting, 0);
  const late = (d: Date | null) => d !== null && now.getTime() - d.getTime() >= c.lateHours * 3_600_000;
  const time = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: c.timeZone }).format(now);
  const lead = total ? `${total} ${total === 1 ? 'thing waits' : 'things wait'}${rows.length > 1 ? '. Oldest first' : ''}.` : '';
  return frame(c, 'Waiting', `<div class="head"><div><h1>Waiting</h1>${lead ? `<p class="muted">${lead}</p>` : ''}</div><p class="small muted again">Checked at ${esc(time)} <a class="btn ghost small" href="/">Check again</a></p></div>
${off.map((a) => `<div class="card off" role="status"><p><b>${esc(a.app.name)} is not reachable.</b> We do not know what waits there. ${a.app.own ? '' : `<a href="${esc(a.app.url)}/">Open it anyway</a>`}</p></div>`).join('')}
${rows.length ? `<div class="card list" role="table" aria-label="What waits"><div class="line hd" role="row"><span role="columnheader">Number</span><span role="columnheader">What</span><span role="columnheader">Oldest</span><span role="columnheader"><span class="sr">Open</span></span></div>${rows.map((i) => `
<div class="line" role="row"><span class="n" role="cell">${i.waiting}</span><div role="cell"><p class="strong">${esc(i.label)}</p><p class="small muted">${esc(i.app)}</p></div><span class="when${late(i.oldest) ? ' old' : ''}" role="cell">${esc(age(i.oldest, now))}</span><span role="cell"><a class="btn small" href="${esc(i.href)}">Open<span class="sr"> ${esc(i.label)}, ${esc(i.app)}</span></a></span></div>`).join('')}</div>`
    : answers.length === 0 ? '<div class="card"><p>No app is connected yet.</p></div>'
      : items.length ? `<div class="card"><p class="strong">Nothing waits${off.length ? ' in the apps that answered' : ''}.</p></div>` : ''}
${quiet.length ? `<p class="muted">Nothing waiting: ${quiet.map((i) => `${esc(i.label)} (${esc(i.app)})`).join(', ')}</p>` : ''}`, staff, '/');
}

/** The same for an unknown address and for a person who is not staff: it does not say which. */
export const notFoundPage = (c: Config) => frame(c, 'Not found', '<div class="card narrow"><h1>404</h1><p>There is nothing here.</p></div>');

const TEXT = {
  expired: ['This sign-in took too long', 'Please begin again.'],
  failed: ['The sign-in did not work', 'Please try again. If it happens again, tell the admins of Crispr One.'],
  refused: ['Crispr One did not accept your sign-in any more', 'Please sign in again. Nothing was changed.'],
  unavailable: ['Crispr One does not answer', 'Nobody can sign in here at the moment. The moderation pages of the apps are not affected by this page.'],
} as const;
export const messagePage = (c: Config, kind: keyof typeof TEXT | 'error') => {
  const [h, p] = kind === 'error' ? ['Something went wrong', 'Please try again in a moment.'] : TEXT[kind];
  return frame(c, h, `<div class="card narrow"><h1>${h}</h1><p>${p}</p><p><a class="btn" href="/">Try again</a></p></div>`);
};
