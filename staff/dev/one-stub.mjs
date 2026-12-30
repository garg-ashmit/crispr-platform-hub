// Stand-in for the staff API of Crispr One (README.md), in memory. For the demo and the tests, never for a server. It checks what Crispr One must check: role, second factor, code, repeats.
// Every code of six digits is right except 000000; each works once.
import { randomUUID } from 'node:crypto';

const P = (id, roll_no, real_name, display_name = real_name, email = `${roll_no ?? real_name.toLowerCase().replaceAll(' ', '.')}@example.test`) => ({ id, roll_no, real_name, display_name, email });
const ago = (min) => new Date(Date.now() - min * 60_000).toISOString();
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const FIRST = ['Asha', 'Rohan', 'Meera', 'Kabir', 'Isha', 'Dev', 'Tara', 'Nikhil'], LAST = ['Rao', 'Nair', 'Joshi', 'Menon', 'Kulkarni', 'Das', 'Patil'];

const HELP_APPS = [['crisper-one', 'Crispr One'], ['content-portal', 'Course portal'], ['rental-service', 'Rentals'], ['campus-drop', 'Campus Drop'], ['techpulse', 'TechPulse'], ['campus-git', 'Git'], ['staff-hub', 'Moderator portal'], ['other', 'Other']];

export function oneStub() {
  const s = {
    calls: [], wrong: 0, usedCodes: new Set(), seen: new Map(), jobs: new Map(), previews: new Map(), picture: PNG,
    /** (method, path) -> {status, body} | 'hang' | 'cut': spoils one answer */
    spoil: undefined,
    accounts: [{ ...P('a1', null, 'Mira Berg'), created_at: ago(2900) }, { ...P('a2', null, 'Robotics Club', 'Robotics'), created_at: ago(1500) }, { ...P('a3', null, 'Anders Holm', 'Anders'), created_at: ago(50) }],
    decided: [{ ...P('a4', null, 'Leela Shah'), created_at: ago(9000), category: 'teacher', decided_at: ago(4000), decided_by: 'Demo Person' }],
    help: [
      { id: 'h1', type: 'bug', app: 'rental-service', app_name: 'Rentals', status: 'open', admins_only: false, created_at: ago(190), from: P('u1', 'bt25cse063', 'Asha Rao', 'asha'), text: 'My rented computer stops after one hour, although I paid for three.\n\nI tried it twice, yesterday and today. A picture is attached.', files: [{ id: 'f1', name: 'screen.png', size: 184_320, content_type: 'image/png', state: 'ok' }, { id: 'f2', name: 'log.txt', size: 5120, content_type: 'text/plain', state: 'ok' }, { id: 'f3', name: 'recording.mp4', size: 41_000_000, content_type: 'video/mp4', state: 'waiting' }], replies: [] },
      { id: 'h2', type: 'feature', app: 'content-portal', app_name: 'Course portal', status: 'open', admins_only: false, created_at: ago(1600), from: P('u2', 'bt24ece017', 'Rohan Nair'), text: 'Please let us sort the papers by year.', files: [], replies: [] },
      { id: 'h3', type: 'feedback', app: 'crisper-one', app_name: 'Crispr One', status: 'open', admins_only: true, created_at: ago(2500), from: P('u3', 'bt25cse101', 'Meera Joshi'), text: 'Something about a moderator that only an admin should read.', files: [], replies: [] },
      { id: 'h4', type: 'bug', app: 'crisper-one', app_name: 'Crispr One', status: 'working', admins_only: false, created_at: ago(5000), from: P('u4', 'bt23csa009', 'Kabir Menon'), text: 'The photo cannot be changed on my phone.', files: [], replies: [{ at: ago(3000), by: 'Demo Person', text: 'Thank you, we can see it too and work on it.' }] }],
    people: [{ ...P('u1', 'bt25cse063', 'Asha Rao', 'asha'), role: 'student', second_factor: false }, { ...P('u2', 'bt24ece017', 'Rohan Nair'), role: 'moderator', second_factor: true }, { ...P('u5', 'bt23cse044', 'Isha Rao'), role: 'student', second_factor: true }, { ...P('u6', 'bt22cse001', 'Dev Rao'), role: 'admin', second_factor: true }, { ...P('a2', null, 'Robotics Club', 'Robotics'), role: 'club', second_factor: false }],
    apps: [['content-portal', 'Course portal', 'on', true], ['rental-service', 'Rentals', 'on', true], ['campus-drop', 'Campus Drop', 'soon', true], ['techpulse', 'TechPulse', 'soon', true], ['campus-git', 'Git', 'soon', true], ['game-lobbies', 'Game Lobbies', 'soon', false]].map(([id, name, state, has_address]) => ({ id, name, state, has_address })),
    clubs: [{ id: 'c1', kind: 'tokens', club: P('a2', null, 'Robotics Club', 'Robotics'), amount: 400, cpu: null, memory_gb: null, disk_gb: null, why: 'Prizes for the line follower contest in January.', created_at: ago(700) },
      { id: 'c2', kind: 'machine', club: P('a5', null, 'Astronomy Club'), amount: null, cpu: 2, memory_gb: 4, disk_gb: 60, why: 'We collect pictures of the sky every night and need a computer that is always on.', created_at: ago(3100) }],
  };
  const no = (status, code, detail) => ({ status, body: { type: 'about:blank', title: 'Refused', status, code, detail } });
  const checkCode = (code) => {
    if (s.wrong >= 5) return no(429, 'code_locked', 'Locked.');
    if (!/^\d{6}$/.test(code ?? '') || code === '000000') { s.wrong++; return no(422, 'code_wrong', 'Wrong code.'); }
    if (s.usedCodes.has(code)) return no(422, 'code_used', 'Used code.');
    s.usedCodes.add(code); s.wrong = 0; return undefined;
  };
  const list = (items) => ({ status: 200, body: { items, next_cursor: null } });
  const size = (t) => ({ person: 1, everyone: 1240, year: 312, branch: 420, year_branch: 104 })[t.kind] ?? t.to - t.from + 1;
  const sample = (t) => Array.from({ length: Math.min(5, size(t)) }, (_, i) => ({ real_name: `${FIRST[(i * 3) % 8]} ${LAST[(i * 2) % 7]}`, roll_no: t.kind === 'person' && !t.who.includes('@') ? t.who : `bt${String(t.year ?? 2025).slice(2)}${t.branch ?? 'cse'}${String((t.from ?? 12) + i).padStart(3, '0')}` }));

  function answer(me, method, path, q, b) {
    const admin = me.roles.includes('admin'), m = (re) => re.exec(path), visible = s.help.filter((h) => admin || !h.admins_only); let x;
    if (path === '/v1/moderation/summary') { const it = (kind, label, l) => ({ kind, label, waiting: l.length, oldest_at: l.map((i) => i.created_at).sort()[0] ?? null, path: '/' }); return { status: 200, body: { app: 'crisper-one', items: [it('accounts', 'Accounts waiting', s.accounts), it('help', 'Help requests', visible.filter((h) => h.status === 'open')), ...(admin ? [it('clubs', 'Club requests', s.clubs)] : [])] } }; }
    if (path === '/v1/staff/accounts/waiting') return list(q.get('state') === 'decided' ? s.decided : s.accounts);
    if ((x = m(/^\/v1\/staff\/accounts\/([\w-]+)\/category$/))) {
      const from = [s.accounts, s.decided].find((l) => l.some((a) => a.id === x[1])); if (!from) return no(404, 'not_found', '');
      const [a] = from.splice(from.findIndex((i) => i.id === x[1]), 1); s.decided.unshift({ ...a, category: b.category, decided_at: ago(0), decided_by: me.name }); return { status: 200, body: {} };
    }
    if (path === '/v1/staff/help') return { status: 200, body: { items: visible.filter((h) => (!q.get('status') || h.status === q.get('status')) && (!q.get('type') || h.type === q.get('type')) && (!q.get('app') || h.app === q.get('app'))).map(({ text, files, replies: _r, ...h }) => ({ ...h, excerpt: text.slice(0, 200), files: files.length })), next_cursor: null, apps: HELP_APPS.map(([id, name]) => ({ id, name })) } };
    if ((x = m(/^\/v1\/staff\/help\/([\w-]+)(?:\/(reply|status))?$/))) {
      const h = visible.find((i) => i.id === x[1]); if (!h) return no(404, 'not_found', '');
      if (x[2] === 'reply') h.replies.push({ at: ago(0), by: me.name, text: b.text }); else if (x[2]) h.status = b.status;
      return { status: 200, body: h };
    }
    if (!admin) return no(403, 'forbidden', 'Only for admins.');
    if (path === '/v1/staff/people') { const w = q.get('q').toLowerCase(); return list(s.people.filter((p) => [p.roll_no, p.real_name, p.email].some((v) => v?.toLowerCase().includes(w))).slice(0, 20)); }
    if ((x = m(/^\/v1\/staff\/people\/([\w-]+)\/moderator$/))) {
      const p = s.people.find((i) => i.id === x[1]); if (!p) return no(404, 'not_found', ''); if (p.id === me.sub) return no(409, 'own_account', ''); if (p.role === 'admin') return no(409, 'admin_on_server', 'Admins are changed only on the server.');
      const c = checkCode(b.code); if (c) return c; p.role = b.on ? 'moderator' : 'student'; return { status: 200, body: { role: p.role } };
    }
    if (path === '/v1/staff/tokens/preview') {
      if (b.target.kind === 'person' && b.target.who.startsWith('nobody')) return no(422, 'not_found_person', '');
      const people = size(b.target), id = randomUUID(); s.previews.set(id, { by: me.sub, people, amount: b.amount ?? 0 });
      return { status: 200, body: { preview_id: id, people, total: people * (b.amount ?? 0), sample: sample(b.target), expires_at: ago(-10) } };
    }
    if (path === '/v1/staff/tokens/apply') {
      const p = s.previews.get(b.preview_id); if (!p || p.by !== me.sub) return no(409, 'preview_expired', '');
      const c = checkCode(b.code); if (c) return c; s.previews.delete(b.preview_id);
      const job_id = randomUUID(); s.jobs.set(job_id, { ...p, at: Date.now() }); return { status: 202, body: { job_id } };
    }
    if ((x = m(/^\/v1\/staff\/tokens\/jobs\/([\w-]+)$/))) { const j = s.jobs.get(x[1]); if (!j) return no(404, 'not_found', ''); const done = Math.min(j.people, Math.floor((Date.now() - j.at) / 25)); return { status: 200, body: { state: done < j.people ? 'running' : 'done', done, people: j.people, tokens: done * j.amount, skipped: 0 } }; }
    if (path === '/v1/staff/apps') return list(s.apps);
    if ((x = m(/^\/v1\/staff\/apps\/([\w-]+)$/))) {
      const a = s.apps.find((i) => i.id === x[1]); if (!a) return no(404, 'not_found', ''); if (b.state === 'on' && !a.has_address) return no(409, 'no_address', '');
      a.state = b.state; return { status: 200, body: a };
    }
    if (path === '/v1/staff/clubs/requests') return list(s.clubs);
    if ((x = m(/^\/v1\/staff\/clubs\/requests\/([\w-]+)\/decision$/))) {
      const i = s.clubs.findIndex((r) => r.id === x[1]); if (i < 0) return no(409, 'already_decided', '');
      if (b.decision === 'yes' && s.clubs[i].kind === 'tokens') { const c = checkCode(b.code); if (c) return c; }
      s.clubs.splice(i, 1); return { status: 200, body: {} };
    }
    return no(404, 'not_found', '');
  }

  /** who(token) -> {sub, name, roles, acr} or undefined. true: the request was for this API. */
  s.handle = async (req, res, who) => {
    const u = new URL(req.url, 'http://x'); if (!/^\/v1\/(staff|moderation)\//.test(u.pathname)) return false;
    let text = ''; for await (const p of req) text += p;
    const me = who(String(req.headers.authorization ?? '').replace(/^Bearer /, '')), body = text ? JSON.parse(text) : undefined, key = req.headers['idempotency-key'];
    s.calls.push({ method: req.method, path: u.pathname, query: u.search, body, key, sub: me?.sub });
    const spoiled = s.spoil?.(req.method, u.pathname);
    if (spoiled === 'hang') return true;
    const staff = me && me.acr === 'urn:crisper:mfa' && me.roles.some((r) => r === 'moderator' || r === 'admin');
    const file = /^\/v1\/staff\/help\/([\w-]+)\/files\/([\w-]+)$/.exec(u.pathname);
    let a;
    if (spoiled && spoiled !== 'cut') a = spoiled;
    else if (!me) a = no(401, 'invalid_token', ''); else if (!staff) a = no(403, 'forbidden', '');
    else if (file) {
      const h = s.help.find((i) => i.id === file[1] && (me.roles.includes('admin') || !i.admins_only)), f = h?.files.find((i) => i.id === file[2] && i.state !== 'refused');
      if (f && f.state !== 'ok') a = no(409, 'file_not_ready', 'Not checked yet.');
      else if (f) { res.writeHead(200, { 'content-type': f.content_type, 'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(f.name)}` }); res.end(f.content ?? (f.content_type.startsWith('image/') ? s.picture : 'text')); return true; }
      a ??= no(404, 'not_found', '');
    } else {
      const { code: _c, ...same } = body ?? {}, k = `${me.sub} ${u.pathname} ${key}`, print = JSON.stringify(same), old = key ? s.seen.get(k) : undefined;
      if (req.method === 'POST' && !key) a = no(400, 'no_key', 'Idempotency-Key is missing.');
      else if (old) a = old.print === print ? old.answer : no(422, 'key_reused', '');
      else { a = answer(me, req.method, u.pathname, u.searchParams, body); if (req.method === 'POST' && a.status < 300) s.seen.set(k, { print, answer: a }); }
    }
    if (spoiled === 'cut') { req.socket.destroy(); return true; }                   // it was done, but nobody hears of it
    const raw = typeof a.body === 'string' ? a.body : JSON.stringify(a.body);
    res.writeHead(a.status, { 'content-type': a.status < 400 ? 'application/json' : 'application/problem+json', 'cache-control': 'no-store', ...a.headers }); res.end(raw); return true;
  };
  return s;
}
