// A picture of the real page with example numbers (needs "npm run build" and Google Chrome):   node dev/picture.mjs   -> ../docs/waiting.png
import { cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { waitingPage } from '../dist/view.js';
const now = new Date(), ago = (m) => new Date(now - m * 60_000), app = (id, name) => ({ id, name, url: `https://${id}.example`, api: '', adminsOnly: false });
const c = { issuer: 'https://one.example', lateHours: 48, timeZone: 'UTC', notice: undefined };
const item = (a, label, waiting, oldest) => ({ app: a, label, waiting, oldest, href: 'https://x.example/' });
const html = waitingPage(c, { sub: 'x', name: 'Mira Berg', admin: true, csrf: 'x', accessToken: '' }, [
  { app: app('a', 'Content Portal'), items: [item('Content Portal', 'Papers waiting', 12, ago(3 * 1440)), item('Content Portal', 'Links waiting', 3, ago(300))] }, { app: app('b', 'Game Lobbies'), items: [item('Game Lobbies', 'Player reports', 2, ago(1500))] },
  { app: app('c', 'Site Desk'), items: [item('Site Desk', 'Site requests', 1, ago(40)), item('Site Desk', 'Site reports', 0, null)] }, { app: app('d', 'Rentals'), items: null, why: 'timeout' }], now);
const t = mkdtempSync(join(tmpdir(), 'staff-')); cpSync('public/assets', join(t, 'assets'), { recursive: true });
writeFileSync(join(t, 'p.html'), html.replaceAll('/assets/', 'assets/')); writeFileSync(join(t, 'assets/app.css'), (await import('node:fs')).readFileSync('public/assets/app.css', 'utf8').replace('/assets/', ''));
writeFileSync(join(t, 's.html'), '<body style="margin:0;padding:30px;background:#D9DFDF;display:flex;gap:40px;width:1700px;box-sizing:border-box"><iframe src=p.html width=1200 height=800 style="border:0"></iframe><iframe src=p.html width=390 height=800 style="border:0"></iframe>');
spawnSync('timeout', ['-k', '2', '25', 'google-chrome', '--headless=new', '--disable-gpu', '--no-first-run', '--hide-scrollbars', '--allow-file-access-from-files', `--user-data-dir=${t}/c`, '--window-size=1700,860', `--screenshot=${process.cwd()}/../docs/waiting.png`, `file://${t}/s.html`]);
try { rmSync(t, { recursive: true, force: true }); } catch { /* Chrome still writes */ }
