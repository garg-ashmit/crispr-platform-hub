import type { Staff } from './auth.js';
import type { Config } from './config.js';
import { age, order, type Answer } from './waiting.js';

/** Everything that is not our own text goes through this. */
export const esc = (v: unknown): string => String(v).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const svg = (d: string) => `<svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${d}"/></svg>`;
/** short: the word below the icon on a phone. The first four stand there, the others behind "More". */
interface Page { href: string; name: string; short: string; adminsOnly: boolean; icon: string }
const PAGES: Page[] = [
  { href: '/', name: 'Waiting', short: 'Waiting', adminsOnly: false, icon: 'M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM12 8v4l3 2' },
  { href: '/moderate', name: 'Library', short: 'Library', adminsOnly: false, icon: 'M5 4h5v16H5zM10 4h5v16h-5zM16 5l3.500-1 3 15-3.500 1z' },
  { href: '/rentals', name: 'Rentals', short: 'Rentals', adminsOnly: false, icon: 'M4 4h16v7H4zM4 13h16v7H4zM8 7.500h3M8 16.500h3' },
  { href: '/authbahn', name: 'AuthBahn', short: 'AuthBahn', adminsOnly: false, icon: '' },
  { href: '/help', name: 'Help requests', short: 'Requests', adminsOnly: false, icon: 'M5 5h14v11H9l-4 4zM9 9h6M9 12h4' },
  { href: '/accounts', name: 'Accounts', short: 'Accounts', adminsOnly: false, icon: '' },
  { href: '/people', name: 'People', short: 'People', adminsOnly: true, icon: '' },
  { href: '/tokens', name: 'Tokens', short: 'Tokens', adminsOnly: true, icon: '' }, { href: '/clubs', name: 'Clubs', short: 'Clubs', adminsOnly: true, icon: '' }, { href: '/apps', name: 'Apps', short: 'Apps', adminsOnly: true, icon: '' },
];
const DOCS_ICON = 'M7 3h7l5 5v13H7zM14 3v5h5M10 13h6M10 17h6', MORE_ICON = 'M5 12h.01M12 12h.01M19 12h.01';

/** The frame of Crispr One. No scripts: the menus are pop-ups of the browser itself, they close with Escape or a click beside them. */
/** The bar with its menus, and the footer: also put around the review pages of the Library. */
export function framePieces(c: Config, staff?: Staff, at = ''): { own: string; top: string; bottom: string } {
  const initials = staff?.name.split(/\s+/).filter(Boolean).map((w) => [...w][0]!).slice(0, 2).join('').toUpperCase() || '?';
  const one = `${esc(new URL(c.issuer).origin)}/`, on = (href: string) => (href === at ? ' class="on" aria-current="page"' : ''), mine = PAGES.filter((p) => staff?.admin || !p.adminsOnly);
  const own = staff ? 'Moderator portal' : 'CRISPR';          // a stranger does not learn what this address is
  const rest = mine.slice(4), link = (p: Page) => `<a href="${p.href}"${on(p.href)}>${p.name}</a>`;
  return { own, top: `<a class="skip" href="#main">To the content</a><header class="top"><div>${staff ? `<button class="mbtn" type="button" popovertarget="menu" aria-label="Open the menu">${svg('M4 7h16M4 12h16M4 17h16')}</button>` : ''}<a class="brand" href="/"><img src="/assets/logo.png" alt="" width="17" height="36">${own}</a>${staff ? `<nav class="nav" aria-label="Crispr"><a class="out" href="${one}">Crispr One</a><a href="/docs"${on('/docs')}>Docs</a></nav>
<div class="who"><span class="pill">${staff.admin ? 'Admin' : 'Moderator'}</span><button class="avatar" type="button" popovertarget="me" aria-label="Your menu">${esc(initials)}</button></div>` : ''}</div></header>
${staff ? `<div id="menu" class="drawer" popover><button class="close" type="button" popovertarget="menu" popovertargetaction="hide" aria-label="Close the menu">${svg('M6 6l12 12M18 6L6 18')}</button><h3>Moderator portal</h3>${mine.map(link).join('')}<h3>More</h3><a href="/docs"${on('/docs')}>Documentation</a><a class="out" href="${one}">Crispr One</a>${c.repoUrl ? `<a href="${esc(c.repoUrl)}" rel="noreferrer">★ Star the repository</a>` : ''}</div><div id="me" class="drop" popover><p><b>${esc(staff.name)}</b><br>${staff.admin ? 'Admin' : 'Moderator'}</p><a href="${one}account">Account</a><form method="post" action="/logout"><input type="hidden" name="csrf" value="${esc(staff.csrf)}"><button>Sign out</button></form></div>
<nav class="second" aria-label="Pages"><div>${mine.map(link).join('')}</div></nav>
<nav class="low" aria-label="Pages, phone">${mine.slice(0, 4).map((p) => `<a href="${p.href}"${on(p.href)}>${svg(p.icon)}${p.short}</a>`).join('')}${rest.length ? `<button type="button" popovertarget="more"${rest.some((p) => p.href === at) ? ' class="on"' : ''}>${svg(MORE_ICON)}More</button>` : `<a href="/docs"${on('/docs')}>${svg(DOCS_ICON)}Docs</a>`}</nav>
${rest.length ? `<div id="more" class="drop up" popover>${rest.map(link).join('')}<a href="/docs"${on('/docs')}>Docs</a></div>` : ''}` : ''}`, bottom: `<footer><div class="in"><div class="about"><div><img src="/assets/logo-on-dark.png" alt="" width="17" height="36">${own}</div>${staff ? '<p>Decisions, help requests and accounts of the Crispr platform.</p>' : ''}${c.createdBy ? `<small>Created by ${esc(c.createdBy)}</small>` : ''}</div>
<nav aria-label="Footer">${staff ? `<div class="col"><h2>Portal</h2>${mine.filter((p) => !p.adminsOnly).map((p) => `<a href="${p.href}">${p.name}</a>`).join('')}</div>${staff.admin ? `<div class="col"><h2>Admin</h2>${mine.filter((p) => p.adminsOnly).map((p) => `<a href="${p.href}">${p.name}</a>`).join('')}</div>` : ''}<div class="col"><h2>Support</h2><a href="/docs">Documentation</a><a href="${one}">Crispr One</a>${c.repoUrl ? `<a href="${esc(c.repoUrl)}" rel="noreferrer">★ Star the repository</a>` : ''}</div>` : c.repoUrl ? `<div class="col"><a href="${esc(c.repoUrl)}" rel="noreferrer">★ Star the repository</a></div>` : ''}</nav></div>
<div class="base"><div><span>CRISPR · Central Research Initiative and Student Public Relations</span>${staff ? '<span>Every decision is recorded.</span>' : ''}</div></div></footer>` };
}
export function frame(c: Config, title: string, main: string, staff?: Staff, at = ''): string {
  const { own, top, bottom } = framePieces(c, staff, at);
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name="robots" content="noindex"><title>${esc(title)} · ${own}</title>
<link rel="icon" href="/assets/logo.png"><link rel="stylesheet" href="/assets/app.css"></head><body${staff ? ' class="in"' : ''}>
${top}
${c.notice ? `<p class="band" role="note">${esc(c.notice)}</p>` : ''}<main id="main">${main}</main>
${bottom}</body></html>`;
}

export function waitingPage(c: Config, staff: Staff, answers: Answer[], now: Date): string {
  const items = answers.flatMap((a) => a.items ?? []), rows = order(items), quiet = items.filter((i) => i.waiting === 0);
  const off = answers.filter((a) => a.items === null), total = rows.reduce((n, i) => n + i.waiting, 0);
  const late = (d: Date | null) => d !== null && now.getTime() - d.getTime() >= c.lateHours * 3_600_000;
  const time = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: c.timeZone }).format(now);
  const lead = total ? `${total} ${total === 1 ? 'item is' : 'items are'} waiting${rows.length > 1 ? '. Oldest first' : ''}.` : '';
  return frame(c, 'Waiting', `<div class="head"><div><h1>Waiting</h1>${lead ? `<p class="muted">${lead}</p>` : ''}</div><p class="small muted again">Checked at ${esc(time)} <a class="btn ghost small" href="/">Check again</a></p></div>
${off.map((a) => `<div class="card off" role="status"><p><b>${esc(a.app.name)} is not reachable.</b> It is not known what is waiting there. ${a.app.own ? '' : `<a href="${esc(a.app.url)}/">Open it anyway</a>`}</p></div>`).join('')}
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

const PARTS: [id: string, name: string, admin?: true][] = [['start', 'Introduction'], ['waiting', 'Waiting'], ['library', 'Library'], ['listings', 'Listings'], ['authbahn', 'AuthBahn'], ['accounts', 'Accounts'], ['requests', 'Help requests'], ['admin', 'For admins', true], ['safety', 'Safety'], ['design', 'System design'], ['release', 'Release process'], ['about', 'About']];
export function docsPage(c: Config, staff: Staff): string {
  const parts = PARTS.filter((p) => staff.admin || !p[2]);
  return frame(c, 'Documentation', `<div class="guide"><nav class="toc" aria-label="Contents">${parts.map(([id, name]) => `<a href="#${id}">${name}</a>`).join('')}</nav><div>
<section id="start"><h1>Documentation</h1><p class="lead">The Moderator portal shows in one place what needs a decision on the Crispr platform. It is available only to moderators and admins who signed in with an authenticator.</p></section>
<section id="waiting"><h2>Waiting</h2><p>The first page asks every app how much work is waiting there, and shows the oldest first. <b>Open</b> leads to the page of that app. If an app does not answer, the page says so; it never assumes that nothing is waiting.</p></section>
<section id="library"><h2>Library</h2><p>Open a course and choose Sessional, Mid sem or End sem. The copies of one exam stand together, the most readable first. A click opens the file with its details.</p><ul><li><b>Green, publish:</b> one copy for each exam. The button becomes active when you have seen every page and confirmed every warning.</li><li><b>Yellow, good effort:</b> the student gets one token, at most three a week.</li><li><b>Red, reject:</b> with a reason that the student sees.</li><li><b>Keys,</b> after the first copy is published: up and down scroll, left is yellow, right is red, Z takes the last one back.</li><li><b>Compare selected</b> shows up to four copies side by side. <b>Fix the cuts</b> goes back to the complete file when pages are missing or cut wrongly.</li></ul>
<h3>OCR queue</h3><p>The bar at the bottom shows which file the computer reads now and which come next, with the number of pages and the time. Drag a file to change the order. A very large file can hold up all others: move it to the end, or select <b>Throw out</b>. That can be undone for one day.</p>
<h3>Courses and published files</h3><p>Add, rename, retire or join courses; a new code takes all files with it. A published file under the wrong course, exam or year is moved under <b>Published files</b>. Everything is listed under <b>Changes</b>.</p></section>
<section id="listings"><h2>Listings</h2><p>Websites and games are listed without a review. If one copies other work, collects passwords or insults somebody, take it down and give a reason. To stop the website itself, ask an admin.</p></section>
<section id="accounts"><h2>Accounts</h2><p>College addresses with a name instead of a roll number can belong to a teacher, a club, or a student who holds an office, such as the general secretary. Choose what fits; <b>Student</b> is a decision too. Until you decide, the person works as a student. A wrong decision can be corrected under <b>Decided</b> for 30 days.</p></section>
<section id="requests"><h2>Help requests</h2><p>Your reply reaches the person as a notice in Crispr One. Set the status to <b>Working</b> when you begin, so that nobody does the same work twice, and to <b>Done</b> at the end. Attached files can be opened after the virus check.</p></section>
<section id="authbahn"><h2>AuthBahn</h2><p>Members report sites that the campus firewall blocks. The sites with the most people come first.</p><ul><li><b>Add to fast list:</b> the site becomes fast for everybody, and the first person who reported it receives 1 token.</li><li><b>Refuse:</b> the request is closed. After three refusals the site is blocked for everybody.</li><li><b>Admins</b> also block and unblock sites, decide requests for more time and disconnect members. Nobody sees which sites a member visits.</li></ul></section>
${staff.admin ? `<section id="admin"><h2>For admins</h2><ul><li><b>People:</b> search by roll number, name or e-mail, and make or remove moderators. A removed moderator is signed out at once.</li><li><b>Tokens:</b> choose the action and the group, check the preview, then confirm with a reason and a code. There is no undo.</li><li><b>Rentals:</b> stop, unlock or delete rentals, close abuse reports, change plans, prices, places and limits, and pause a service. These changes ask for a sign-in of the last 10 minutes.</li><li><b>Clubs:</b> requests for tokens, a permanent machine or hosting.</li><li><b>Apps:</b> shows an app on the home page as available or coming soon. The app itself keeps running.</li></ul></section>` : ''}
<section id="safety"><h2>Safety</h2><ul><li>Never share a code from your authenticator, not even with another moderator.</li><li>Sign out on computers that other people use.</li><li>Decide only on what you have opened yourself, and never on your own files or requests.</li><li>Every decision is recorded with name and time.</li></ul></section>
<section id="design"><h2>System design of the Moderator portal</h2><div class="pic"><img src="/assets/system.svg" alt="System design: the portal asks the apps what is waiting, and sends every decision to Crispr One, which checks the rights again. It stores only sessions."></div></section>
<section id="release"><h2>Release process</h2><p>Every change is tested before it reaches the server. If a new version does not start, the previous version remains active.</p><div class="pic thin"><img src="/assets/release.svg" alt="How a change reaches the server"></div></section>
<section id="about"><h2>About</h2><p>${c.createdBy ? `Created by ${esc(c.createdBy)} for CRISPR` : 'Made for CRISPR'}, the Central Research Initiative and Student Public Relations club of IIIT Nagpur.</p></section></div></div>`, staff, '/docs');
}
