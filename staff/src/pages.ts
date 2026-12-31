import { randomUUID } from 'node:crypto';
import type { Staff } from './auth.js';
import type { Config } from './config.js';
import { ACTIONS, STATES, TYPES, query, type Account, type Action, type AppRow, type ClubRequest, type Found, type Help, type HelpRow, type HelpStatus, type Job, type List, type Person, type Preview, type Target } from './one.js';
import { esc, frame } from './view.js';
import { age } from './waiting.js';

/** A line on top of the page. bad: it was not done. */
export interface Note { text: string; bad?: boolean }
export type Fields = Record<string, string>;

export const n = (v: number) => new Intl.NumberFormat('en-GB').format(v);
export const count = (v: number, one: string, more = `${one}s`) => `${n(v)} ${v === 1 ? one : more}`;
export const note = (m?: Note) => (m ? `<div class="card note${m.bad ? ' off' : ''}" role="${m.bad ? 'alert' : 'status'}"><p>${esc(m.text)}</p></div>` : '');
/** csrf: the hidden word of the session. key: the same form sent twice is done once. */
export const hidden = (s: Staff, more: Fields = {}, key: string = randomUUID()) => Object.entries({ csrf: s.csrf, key, ...more }).map(([k, v]) => `<input type="hidden" name="${k}" value="${esc(v)}">`).join('');
const codeField = (id: string) => `<label for="${id}">Code from your authenticator app</label><input id="${id}" name="code" class="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9 ]{6,7}" maxlength="7" required>`;
const name = (p: Person) => esc(p.realName || p.displayName || p.email);
const also = (p: Person) => (p.displayName && p.realName && p.displayName !== p.realName ? ` <span class="muted">shown as ${esc(p.displayName)}</span>` : '');
const who = (p: Person) => `<p class="strong">${name(p)}${also(p)}</p><p class="small muted">${p.rollNo ? `${esc(p.rollNo.toUpperCase())}, ` : ''}${esc(p.email)}</p>`;
export const when = (c: Config, d: Date) => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: c.timeZone }).format(d);
export const empty = (text: string) => `<div class="card"><p class="strong">${text}</p></div>`;
const more = (path: string, q: Record<string, string | undefined>, next: string | null) => (next ? `<p><a class="btn ghost" href="${esc(path + query({ ...q, cursor: next }))}">Show more</a></p>` : '');
export const tabs = (label: string, all: [href: string, text: string, on: boolean][]) => `<nav class="tabs" aria-label="${label}">${all.map(([href, text, on]) => `<a href="${esc(href)}"${on ? ' class="on" aria-current="true"' : ''}>${text}</a>`).join('')}</nav>`;
export const options = (all: [value: string, text: string][], now: string | undefined) => all.map(([v, t]) => `<option value="${esc(v)}"${v === (now ?? '') ? ' selected' : ''}>${esc(t)}</option>`).join('');

export const CATEGORY = { teacher: 'Teacher', club: 'Club', student: 'Student' } as const;
const TYPE = { bug: 'Bug', feature: 'Feature', feedback: 'Feedback' } as const, STATUS = { open: 'Open', working: 'Working', done: 'Done' } as const;

export function accountsPage(c: Config, s: Staff, decided: boolean, l: List<Account>, m?: Note): string {
  const now = new Date();
  return frame(c, 'Accounts', `<h1>Accounts waiting</h1><p class="muted lead">These college addresses have a name instead of a roll number: teachers, clubs, or students who hold an office, such as the general secretary. Until you decide, the person works as a student. They get a notice about your decision.</p>${note(m)}
${tabs('Which accounts', [['/accounts', 'Waiting', !decided], ['/accounts?state=decided', 'Decided', decided]])}
${l.items.length ? `<div class="card list">${l.items.map((a) => `
<section class="row" aria-label="${name(a)}"><div class="grow">${who(a)}<p class="small muted">${a.decided ? `${CATEGORY[a.decided.category]}, decided by ${esc(a.decided.by)}, ${esc(when(c, a.decided.at))}` : `First sign-in ${esc(ago(a.createdAt, now))}`}</p></div>
<form class="choice" method="post" action="/accounts/${a.id}">${hidden(s, { name: a.realName || a.email, ...(decided ? { state: 'decided' } : {}) })}${(Object.keys(CATEGORY) as (keyof typeof CATEGORY)[]).filter((k) => k !== a.decided?.category).map((k) => `<button class="btn ghost" name="category" value="${k}">${CATEGORY[k]}</button>`).join('')}</form></section>`).join('')}</div>${more('/accounts', { state: decided ? 'decided' : undefined }, l.next)}`
    : empty(decided ? 'No decisions in the last 30 days.' : 'No account waits for a decision.')}`, s, '/accounts');
}
export const ago = (d: Date, now: Date) => { const a = age(d, now); return a === 'just now' ? a : `${a} ago`; };

export function helpPage(c: Config, s: Staff, f: { status: HelpStatus; type?: string; app?: string }, l: List<HelpRow> & { apps: { id: string; name: string }[] }, m?: Note): string {
  const now = new Date(), { status, type, app } = f;
  return frame(c, 'Help requests', `<h1>Help requests</h1>${note(m)}
${tabs('Status', STATES.map((x): [string, string, boolean] => [`/help${query({ status: x, type, app })}`, STATUS[x], x === status]))}
<form class="filter" method="get" action="/help"><input type="hidden" name="status" value="${status}"><label for="type">Type</label><select id="type" name="type">${options([['', 'All types'], ...TYPES.map((t): [string, string] => [t, TYPE[t]])], type)}</select>
${l.apps.length ? `<label for="app">App</label><select id="app" name="app">${options([['', 'All apps'], ...l.apps.map((a): [string, string] => [a.id, a.name])], app)}</select>` : ''}<button class="btn ghost">Show</button></form>
${l.items.length ? `<div class="card list">${l.items.map((h) => `
<a class="row link" href="/help/${h.id}"><span class="grow"><span class="tags"><b class="tag">${TYPE[h.type]}</b><span class="tag plain">${esc(h.app)}</span>${h.adminsOnly ? '<span class="tag dark">Only for admins</span>' : ''}</span><span class="block">${esc(h.excerpt)}</span><span class="block small muted">${name(h.from)}, ${esc(ago(h.createdAt, now))}${h.files ? `, ${count(h.files, 'file')}` : ''}</span></span></a>`).join('')}</div>${more('/help', { status, type, app }, l.next)}`
    : empty(`Nothing here${type || app ? ' with this filter' : ''}.`)}`, s, '/help');
}

/** What the browser may show inside our page. Everything else is only a download. */
export const SAFE: Record<string, 'img' | 'video'> = { 'image/png': 'img', 'image/jpeg': 'img', 'image/gif': 'img', 'image/webp': 'img', 'video/mp4': 'video', 'video/webm': 'video' };
const size = (b: number) => (b >= 1e6 ? `${(b / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1000))} kB`);

export function helpOnePage(c: Config, s: Staff, h: Help, o: { note?: Note; text?: string; key?: string } = {}): string {
  return frame(c, 'Help request', `<p class="back"><a href="/help?status=${h.status}">Back to the list</a></p>${note(o.note)}
<div class="head"><div><h1>${TYPE[h.type]}: ${esc(h.app)}</h1><p class="tags"><span class="tag">${STATUS[h.status]}</span>${h.adminsOnly ? '<span class="tag dark">Only for admins</span>' : ''}</p></div><p class="small muted">${esc(when(c, h.createdAt))}</p></div>
<div class="card">${who(h.from)}<p class="said">${esc(h.text)}</p>${h.files.length ? `<h2>Files</h2><ul class="files">${h.files.map((f) => {
    const src = `/help/${h.id}/files/${f.id}`, kind = SAFE[f.type];
    return `<li>${f.state === 'ok' && kind === 'img' ? `<a href="${src}"><img src="${src}" alt="${esc(f.name)}" loading="lazy"></a>` : f.state === 'ok' && kind === 'video' ? `<video controls preload="none" src="${src}"></video>` : ''}
<p class="small"><span class="strong">${esc(f.name)}</span> <span class="muted">${size(f.size)}</span> ${f.state === 'ok' ? `<a href="${src}?download=1">Download</a>` : f.state === 'waiting' ? '<span class="muted">Not checked for viruses yet. Look again in a few minutes.</span>' : '<b class="badtext">Refused by the virus check. Nobody can open it.</b>'}</p></li>`;
  }).join('')}</ul>` : ''}</div>
${h.replies.map((r) => `<div class="card reply"><p class="small muted"><b>${esc(r.by)}</b>, ${esc(when(c, r.at))}</p><p class="said">${esc(r.text)}</p></div>`).join('')}
<div class="card"><h2>Reply</h2><form class="fields" method="post" action="/help/${h.id}/reply">${hidden(s, {}, o.key)}<label for="text">The person gets this as a notice in Crispr One</label><textarea id="text" name="text" rows="5" maxlength="2000" required>${esc(o.text ?? '')}</textarea><p><button class="btn">Send reply</button></p></form></div>
<div class="card"><h2>Status</h2><form class="choice" method="post" action="/help/${h.id}/status">${hidden(s)}${STATES.map((x) => (x === h.status ? `<span class="btn now" aria-current="true">${STATUS[x]}</span>` : `<button class="btn ghost" name="status" value="${x}">${STATUS[x]}</button>`)).join('')}</form></div>`, s, '/help');
}

const ROLE = { student: 'Student', teacher: 'Teacher', club: 'Club', moderator: 'Moderator', admin: 'Admin' } as const;
export function peoplePage(c: Config, s: Staff, q: string, found: Found[] | undefined, o: { note?: Note; open?: string; key?: string } = {}): string {
  const change = (p: Found) => {
    if (p.id === s.sub) return '<p class="small muted">This is you. Nobody changes the own role.</p>';
    if (p.role === 'admin') return '<p class="small muted">Admins are changed only on the server.</p>';
    const off = p.role === 'moderator';
    return `<details${o.open === p.id ? ' open' : ''}><summary class="btn ghost">${off ? 'Remove moderator' : 'Make moderator'}</summary><form class="fields" method="post" action="/people/${p.id}">${hidden(s, { q, on: off ? 'false' : 'true', name: p.realName || p.email }, o.open === p.id ? o.key : undefined)}
<p class="small">${off ? 'All sessions of this person end at once.' : p.secondFactor ? 'The person can moderate from the next sign-in on.' : 'This person has no authenticator yet. The powers start only when they have set one up.'}</p>${codeField(`c-${p.id}`)}<p><button class="btn${off ? ' danger' : ''}">${off ? 'Remove moderator' : 'Make moderator'}</button></p></form></details>`;
  };
  return frame(c, 'People', `<h1>People</h1>${note(o.note)}<form class="search" method="get" action="/people" role="search"><label for="q">Roll number, name or e-mail</label><div><input id="q" name="q" value="${esc(q)}" minlength="2" maxlength="100" autocomplete="off" required><button class="btn">Search</button></div></form>
${found === undefined ? '' : found.length ? `<div class="card list">${found.map((p) => `
<section class="row" aria-label="${name(p)}"><div class="grow">${who(p)}<p class="tags"><span class="tag${p.role === 'admin' || p.role === 'moderator' ? '' : ' plain'}">${ROLE[p.role]}</span>${p.secondFactor ? '<span class="tag plain">Authenticator set up</span>' : ''}</p></div><div class="act">${change(p)}<p class="small"><a href="/tokens?who=${encodeURIComponent(p.rollNo ?? p.email)}">Tokens</a></p></div></section>`).join('')}</div>${found.length >= 20 ? '<p class="muted">Only the first 20 are shown. Type more to find the right person.</p>' : ''}`
    : empty('Nobody found. People appear here after their first sign-in at Crispr One.')}`, s, '/people');
}

const VERB: Record<Action, string> = { give: 'Give', take: 'Take', freeze: 'Freeze', unfreeze: 'Unfreeze' };
const KIND: [Target['kind'], string][] = [['person', 'One person'], ['everyone', 'Everyone'], ['year', 'A year'], ['branch', 'A branch'], ['year_branch', 'Year and branch'], ['range', 'Roll numbers from, to']];

/** Without scripts: the style sheet shows the fields that belong to the chosen action and group. */
export function tokensPage(c: Config, s: Staff, f: Fields = {}, m?: Note): string {
  const v = (k: string) => esc(f[k] ?? ''), action = f.action || 'give', kind = f.kind || 'person';
  const radio = (field: string, value: string, text: string, now: string) => `<label class="radio"><input type="radio" name="${field}" value="${value}"${value === now ? ' checked' : ''}><span>${text}</span></label>`;
  const text = (k: string, label: string, forKinds: string, more: string) => `<div class="f ${forKinds}"><label for="${k}">${label}</label><input id="${k}" name="${k}" value="${v(k)}" autocomplete="off" ${more}></div>`;
  const box = (k: string, label: string) => `<label class="check"><input type="checkbox" name="${k}" value="1"${f[k] ? ' checked' : ''}> ${label}</label>`;
  return frame(c, 'Tokens', `<h1>Tokens</h1><p class="muted lead">First you see who and how many. Nothing happens before you confirm. Teachers never get tokens.</p>${note(m)}
<form class="card fields tokens" method="post" action="/tokens">${hidden(s)}
<fieldset><legend>What</legend><div class="radios">${ACTIONS.map((a) => radio('action', a, VERB[a], action)).join('')}</div>
<p class="small muted f a-freeze">A frozen balance cannot be spent or sent. Earning goes on.</p><p class="small muted f a-take">Nobody goes below 0: whoever has less loses only what is there.</p></fieldset>
<div class="f a-amount"><label for="amount">Tokens for each person, 1 to 99</label><input id="amount" name="amount" class="short" value="${v('amount')}" inputmode="numeric" maxlength="2" autocomplete="off"></div>
<fieldset><legend>Who</legend><div class="radios">${KIND.map(([k, t]) => radio('kind', k, t, kind)).join('')}</div>
<div class="grid">${text('who', 'Roll number or e-mail', 'k-person wide', 'maxlength="100"')}${text('program', 'Programme letters', 'k-year k-branch k-year_branch k-range', 'maxlength="10" placeholder="bt"')}${text('year', 'Admission year', 'k-year k-year_branch k-range', 'inputmode="numeric" maxlength="4" placeholder="2025"')}${text('branch', 'Branch', 'k-branch k-year_branch k-range', 'maxlength="10" placeholder="cse"')}${text('from', 'From number', 'k-range first', 'inputmode="numeric" maxlength="4"')}${text('to', 'To number', 'k-range', 'inputmode="numeric" maxlength="4"')}</div>
<p class="small muted f k-year k-branch k-year_branch">Leave the programme letters empty to include every programme.</p>
<div class="f k-everyone">${box('club', 'Clubs too')}${box('staff', 'Moderators and admins too')}</div></fieldset>
<p><button class="btn">Show who it is</button></p></form>`, s, '/tokens');
}

/** What the preview page carries, sealed, so that nobody can confirm something other than what was shown. */
export interface Carried { action: Action; amount?: number; target: Target; people: number; total: number; sample: { realName: string; rollNo: string | null }[]; id: string; until: number }
export function targetText(t: Target): string {
  const p = 'program' in t && t.program ? `${t.program.toUpperCase()} ` : '';
  switch (t.kind) {
    case 'person': return t.who;
    case 'everyone': return `everyone${t.include.length ? `, with ${t.include.map((x) => (x === 'club' ? 'clubs' : 'moderators and admins')).join(' and ')}` : ''}`;
    case 'year': return `${p}admission year ${t.year}`;
    case 'branch': return `${p}branch ${t.branch.toUpperCase()}`;
    case 'year_branch': return `${p}${t.branch.toUpperCase()}, admission year ${t.year}`;
    case 'range': return `${p}${t.branch.toUpperCase()} ${t.year}, numbers ${t.from} to ${t.to}`;
  }
}
export function previewPage(c: Config, s: Staff, p: Carried, sealed: string, o: { note?: Note; reason?: string; key?: string } = {}): string {
  const people = p.target.kind === 'person' || (p.target.kind === 'everyone' && p.target.include.length) ? count(p.people, 'person', 'people') : count(p.people, 'student'), amounts = p.amount !== undefined, tokens = count(p.total, 'token');
  const button = amounts ? `${VERB[p.action]} ${tokens}` : `${VERB[p.action]} for ${people}`, left = p.people - p.sample.length;
  return frame(c, 'Check', `<p class="back"><a href="/tokens">Back, change nothing</a></p><h1>Check before you confirm</h1>${note(o.note)}
<div class="card"><p class="big">${people}${amounts ? `, ${tokens}` : ''}</p><p>${VERB[p.action]} ${amounts ? `${count(p.amount!, 'token')} ${p.action === 'take' ? 'from' : 'to'} each: ` : 'the balance of: '}<b>${esc(targetText(p.target))}</b>.${p.action === 'take' ? ' Whoever has less loses only what is there.' : ''}</p>
${p.sample.length ? `<h2>${left > 0 ? 'Some of them' : 'Who it is'}</h2><ul class="names">${p.sample.map((x) => `<li>${esc(x.realName || 'No name')}${x.rollNo ? ` <span class="muted">${esc(x.rollNo.toUpperCase())}</span>` : ''}</li>`).join('')}</ul>${left > 0 ? `<p class="small muted">and ${n(left)} more</p>` : ''}` : ''}</div>
${p.people ? `<form class="card fields" method="post" action="/tokens/apply">${hidden(s, { sealed }, o.key)}<label for="reason">Reason (goes into the log)</label><input id="reason" name="reason" value="${esc(o.reason ?? '')}" maxlength="200" required autocomplete="off">${codeField('code')}
<p><button class="btn${p.action === 'take' || p.action === 'freeze' ? ' danger' : ''}">${button}</button></p><p class="small muted">You can confirm until ${esc(new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: c.timeZone }).format(p.until))}. There is no undo.</p></form>` : '<p class="muted">Nobody fits, so there is nothing to confirm.</p>'}`, s, '/tokens');
}
export const carry = (p: Preview, action: Action, amount: number | undefined, target: Target): Carried => ({ action, ...(amount === undefined ? {} : { amount }), target, people: p.people, total: p.total, sample: p.sample, id: p.id, until: p.expiresAt.getTime() });

export function jobPage(c: Config, s: Staff, j: Job): string {
  const title = { waiting: 'It starts in a moment', running: 'Working', done: 'Done', failed: 'It stopped before the end' }[j.state], going = j.state === 'waiting' || j.state === 'running';
  return frame(c, title, `<h1>${title}</h1><div class="card${j.state === 'failed' ? ' off' : ''}" role="status"><progress max="${Math.max(1, j.people)}" value="${j.done}" aria-label="Progress"></progress><p class="big">${n(j.done)} of ${count(j.people, 'person', 'people')}</p>
${j.tokens || j.skipped ? `<p>${[j.tokens ? `${count(j.tokens, 'token')} booked${going ? ' so far' : ''}` : '', j.skipped ? `${count(j.skipped, 'person', 'people')} left out` : ''].filter(Boolean).join(', ')}.</p>` : ''}${going ? '<p class="small muted">This page looks again by itself. You can close it: the work goes on.</p>' : j.state === 'failed' ? '<p>Nobody was booked twice. Tell the admin of the server before you try the rest again.</p>' : ''}</div>
<p><a class="btn ghost" href="${going ? `/tokens/jobs/${j.id}` : '/tokens'}">${going ? 'Look again' : 'Back to Tokens'}</a></p>`, s, '/tokens');
}

const WISH = { tokens: 'Tokens', machine: 'Permanent machine', hosting: 'Hosting' } as const;
export function clubsPage(c: Config, s: Staff, l: List<ClubRequest>, o: { note?: Note; open?: string; decision?: string; text?: string; key?: string } = {}): string {
  const now = new Date();
  const form = (r: ClubRequest, yes: boolean) => {
    const here = o.open === r.id && o.decision === (yes ? 'yes' : 'no'), id = `${yes ? 'y' : 'n'}-${r.id}`, books = yes && r.kind === 'tokens';
    return `<details${here ? ' open' : ''}><summary class="btn ghost">${yes ? 'Yes' : 'No'}</summary><form class="fields" method="post" action="/clubs/${r.id}">${hidden(s, { decision: yes ? 'yes' : 'no', kind: r.kind, name: r.club.realName || r.club.email }, here ? o.key : undefined)}
${yes ? `<p class="small">${books ? `${count(r.amount ?? 0, 'token')} are booked at once.` : 'The club gets the answer. You set the machine up by hand afterwards.'}</p>` : ''}<label for="t-${id}">Text for the club${yes ? ' (can stay empty)' : ''}</label><textarea id="t-${id}" name="text" rows="3" maxlength="1000"${yes ? '' : ' required'}>${here ? esc(o.text ?? '') : ''}</textarea>${books ? codeField(`c-${id}`) : ''}
<p><button class="btn${yes ? '' : ' danger'}">${books ? `Yes, book ${count(r.amount ?? 0, 'token')}` : yes ? 'Yes' : 'No, refuse'}</button></p></form></details>`;
  };
  return frame(c, 'Club requests', `<h1>Club requests</h1>${note(o.note)}
${l.items.map((r) => `<section class="card" aria-label="${name(r.club)}"><div class="head tight"><div>${who(r.club)}</div><p class="small muted">${esc(ago(r.createdAt, now))}</p></div>
<p class="big">${r.kind === 'tokens' ? count(r.amount ?? 0, 'token') : WISH[r.kind]}</p>${r.kind === 'tokens' ? '' : `<dl class="wish">${([['CPU', r.cpu, r.cpu === 1 ? 'core' : 'cores'], ['Memory', r.memoryGb, 'GB'], ['Disk', r.diskGb, 'GB']] as const).filter((w) => w[1] !== null).map(([k, v, u]) => `<div><dt>${k}</dt><dd>${n(v!)} ${u}</dd></div>`).join('')}</dl>`}
<p class="said">${esc(r.why)}</p><div class="two">${form(r, true)}${form(r, false)}</div></section>`).join('') || empty('No club waits for an answer.')}${more('/clubs', {}, l.next)}`, s, '/clubs');
}

export const APP_STATE = { on: 'On', soon: 'Coming soon' } as const;
export function appsPage(c: Config, s: Staff, l: AppRow[], m?: Note): string {
  const choice = (a: AppRow) => (['on', 'soon'] as const).map((k) => (k === a.state ? `<span class="btn now" aria-current="true">${APP_STATE[k]}</span>`
    : `<button class="btn ghost" name="state" value="${k}"${k === 'on' && !a.hasAddress ? ' disabled' : ''}>${APP_STATE[k]}</button>`)).join('');
  return frame(c, 'Apps', `<h1>Apps</h1><p class="muted lead">This changes only the button on the home page. The app keeps running.</p>${note(m)}
${l.length ? `<div class="card list">${l.map((a) => `
<section class="row" aria-label="${esc(a.name)}"><div class="grow"><p class="strong">${esc(a.name)}</p>${a.hasAddress ? '' : '<p class="small muted">No address in the settings yet, so it cannot be switched on.</p>'}</div>
<form class="choice" method="post" action="/apps/${a.id}">${hidden(s, { name: a.name })}${choice(a)}</form></section>`).join('')}</div>` : empty('Crispr One names no apps.')}`, s, '/apps');
}

export function troublePage(c: Config, s: Staff, at: string, text: string): string {
  return frame(c, 'Not possible now', `<div class="card narrow"><h1>Not possible now</h1><p>${esc(text)}</p><p><a class="btn" href="${esc(at)}">Try again</a></p></div>`, s, at);
}
