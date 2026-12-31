// Stand-ins for the Library and Rentals, in memory. For the demo and the tests, never for a server. They check role, second factor and, in Rentals, a new sign-in, like the real ones.
import { randomUUID } from 'node:crypto';
const ago = (min) => new Date(Date.now() - min * 60_000).toISOString();
const no = (status, code, title, detail) => ({ status, body: { status, code, title, ...(detail ? { detail } : {}) } }), ok = (body = { ok: true }) => ({ status: 200, body });
const PROGRAMMES = { CSE: 'Computer Science', CSA: 'AI and Machine Learning', CSD: 'Data Science', CSH: 'HCI and Gaming', ECE: 'Electronics', ECI: 'Internet of Things' };
const C = (code, title, aliases, credits, offerings, papers, material, waiting = 0, retired = false) => ({ code, title, aliases, credits, offerings: offerings.map(([programme, semester]) => ({ programme, semester })), papers, material, waiting, retired });

export function appsStub() {
  const s = {
    /** set by a test: (method, path) => answer, or undefined for the normal one */
    spoil: undefined, calls: [], freshNeeded: false,
    courses: [C('CSL207', 'Operating Systems', 'OS', 4, [['CSE', 4], ['CSA', 4]], 14, 9, 6), C('CSL301', 'Database Management Systems', 'DBMS SQL', 4, [['CSE', 5], ['CSD', 5]], 18, 12, 3), C('CSL302', 'Computer Networks', 'CN', 4, [['CSE', 5]], 11, 4), C('CSL421', 'Artificial Intelligence', 'AI', 4, [['CSA', 5], ['CSE', 0]], 7, 2), C('CSL422', 'Machine Learning', 'ML', 4, [['CSA', 4]], 9, 5, 2), C('ECL309', 'Electronic Instrumentation', '', null, [], 0, 0), C('CSL109', 'Introduction to Data and Analytics', '', 4, [['CSD', 1]], 1, 0, 0, true)],
    proposed: [{ code: 'CSL455', name: 'Topics in Artificial Intelligence', files: 2, oldest: ago(3000) }],
    files: [['Artificial Intelligence End sem 2024-25', 'CSL421', 'pyq', 'end_sem', 2024, 4], ['Database Management Systems Mid sem 2024-25', 'CSL301', 'pyq', 'mid_sem', 2024, 2], ['Networks, complete notes', 'CSL302', 'notes', null, 2025, 96]].map(([title, course, type, exam_type, year, pages]) => ({ id: randomUUID(), title, course, type, exam_type, year, pages })),
    changes: [{ at: ago(600), action: 'course_add', detail: { to: { code: 'CSL466', title: 'Blockchain Technology' } } }, { at: ago(900), action: 'move_published', detail: { from: { title: 'Topics in AI End sem', course: 'CSL421', exam: 'end_sem', year: 2024 }, to: { title: 'Topics in AI End sem', course: 'CSL455', exam: 'end_sem', year: 2024 } } }],
    listings: [{ id: randomUUID(), type: 'listing', kind: 'website', title: 'Sketch2Shape', maker: 'asha (Asha Rao)', description: 'Turns a hand-drawn sketch into a 3D model that can be viewed in the browser.', category: 'Project', players: '', systems: '', how_to_run: '', source_url: 'https://github.com/example/sketch2shape', address: 'https://sketch2shape.student.crispr.test', files: [], created_at: ago(400), path: '/hosting' },
      { id: randomUUID(), type: 'listing', kind: 'game', title: 'Star Chaser', maker: 'rohan (Rohan Nair)', description: 'Collect the stars before the others do.', category: '', players: '2 to 16', systems: 'Windows, Linux', how_to_run: '1. Download and extract the archive.\n2. Start StarChaser.\n3. Enter the server address.', source_url: '', address: 'https://star-chaser.student.crispr.test', files: [{ name: 'StarChaser-windows.zip', bytes: 84e6 }], created_at: ago(1500), path: '/games' }],
    rentals: [['sketch2shape', 'hosting', 'Medium', 'active', 'bt25cse063@example.test', false, null, ['stop']], ['Ubuntu 24.04 LTS', 'linux-instances', 'Free', 'active', 'bt23cse044@example.test', false, { text: 'Paid, but not running', since: ago(90) }, ['stop']], ['coin-machine', 'hosting', 'Large', 'stopped', 'bt24ece011@example.test', true, null, ['unlock', 'delete']]].map(([label, backend, plan, state, owner, locked, problem, can]) => ({ id: randomUUID(), label, backend, plan, state, owner_sub: randomUUID(), owner, locked, created_at: ago(5000), why_stopped: locked ? 'Stopped by an admin: mining' : null, problem, can })),
    reports: [], controls: [['*', 'Everything'], ['hosting', 'Hosting'], ['linux-instances', 'Linux Playground'], ['game-lobbies', 'Game Lobbies']].map(([scope, name]) => ({ scope, name, paused: scope === 'game-lobbies', reason: scope === 'game-lobbies' ? 'Not open yet' : '', since: scope === 'game-lobbies' ? ago(4000) : null, allowed: scope === 'game-lobbies' ? 1 : 0 })),
    plans: [['host-free', 'hosting', 'Free', 0, null, 250, 128, 1, 0], ['host-small', 'hosting', 'Small', 1, null, 500, 256, 1, 100], ['host-medium', 'hosting', 'Medium', 2, null, 500, 512, 2, 300], ['host-large', 'hosting', 'Large', 4, null, 1000, 1024, 5, 500], ['linux-free', 'linux-instances', 'Free', 0, 7, 500, 512, 5, 0], ['linux-small', 'linux-instances', 'Small', 4, 20, 1000, 1024, 10, 0]].map(([slug, backend, name, t, h, cpu, m, st, db]) => ({ slug, backend, name, active: true, tokens_per_week: t, units_per_week: t, weekly_hours: h, cpu_millicores: cpu, memory_mib: m, storage_gib: st, database_mib: db })),
    services: [{ backend: 'hosting', places: null, paid_only: 0 }, { backend: 'linux-instances', places: 15, paid_only: 5 }], limits: { max_rentals: 3, creates_per_hour: 10, cpu_millicores: 4000, memory_mib: 6144, storage_gib: 40 },
  };
  s.reports = [{ id: randomUUID(), category: 'mining', target: 'https://coin-machine.student.crispr.test', detail: 'This page makes my laptop very loud and hot.', state: 'open', created_at: ago(700), handled_at: null, resolution: null, rental: { id: s.rentals[2].id, label: 'coin-machine', state: 'stopped' } }];

  function library(method, path, q, b) {
    const L = '/v1/moderation/library', m = (re) => re.exec(path)?.slice(1).map(decodeURIComponent);
    if (path === '/v1/moderation/summary') return ok({ app: 'content-portal', items: [{ kind: 'uploads', label: 'Papers waiting', waiting: 11, oldest_at: ago(4400), path: '/moderate' }, { kind: 'links', label: 'Links waiting', waiting: 3, oldest_at: ago(300), path: '/moderate' }] });
    let x;
    const code = (v) => String(v ?? '').toUpperCase().replace(/[\s-]/g, '');
    if (path === `${L}/courses` && method === 'GET') { const t = (q.get('q') ?? '').toLowerCase().replace(/[-]/g, ''), show = q.get('show'); return ok({ items: s.courses.filter((c) => (`${c.code} ${c.title} ${c.aliases}`.toLowerCase().includes(t)) && (show === 'retired' ? c.retired : !c.retired && (show !== 'empty' || !(c.papers + c.material + c.waiting)))), proposed: s.proposed, programmes: PROGRAMMES }); }
    const check = () => (!/^[A-Z]{2,4}F?\d{2,3}$/.test(code(b.code)) ? no(400, 'invalid_request', 'The code has 2 to 4 letters and 2 or 3 digits, such as CSL301') : (b.title ?? '').length < 3 ? no(400, 'invalid_request', 'Name of the course: 3 to 200 characters') : undefined);
    if (path === `${L}/courses`) { const e = check(); if (e) return e; if (s.courses.some((c) => c.code === code(b.code))) return no(409, 'course_exists', 'A course with this code exists already'); const p = s.proposed.find((y) => y.code === code(b.code)); s.proposed = s.proposed.filter((y) => y !== p); const c = { ...b, code: code(b.code), retired: false, papers: 0, material: 0, waiting: p?.files ?? 0 }; s.courses.push(c); s.changes.unshift({ at: ago(0), action: 'course_add', detail: { to: c } }); return ok(c); }
    if ((x = m(/library\/courses\/([^/]+)$/))) { const c = s.courses.find((y) => y.code === x[0]); if (!c) return no(404, 'not_found', 'This course does not exist any more'); const e = check(); if (e) return e; if (code(b.code) !== c.code && s.courses.some((y) => y.code === code(b.code))) return no(409, 'course_exists', 'A course with this code exists already'); const was = { ...c }; Object.assign(c, b, { code: code(b.code) }); s.changes.unshift({ at: ago(0), action: 'course_change', detail: { from: was, to: { ...c }, files: was.code === c.code ? 0 : c.papers } }); return ok(c); }
    if ((x = m(/library\/courses\/([^/]+)\/join$/))) { const t = s.courses.find((y) => y.code === b.into), c = s.courses.find((y) => y.code === x[0]), p = s.proposed.find((y) => y.code === x[0]); if (!t || !(c || p)) return no(404, 'not_found', 'This course does not exist any more'); const files = p?.files ?? c.papers + c.material; if (c) { t.papers += c.papers; t.material += c.material; } else t.waiting += files; s.courses = s.courses.filter((y) => y !== c); s.proposed = s.proposed.filter((y) => y !== p); s.changes.unshift({ at: ago(0), action: 'course_join', detail: { from: { code: x[0] }, into: t.code, files } }); return ok({ files }); }
    if (path === `${L}/files`) return ok({ items: s.files.filter((f) => f.title.toLowerCase().includes((q.get('q') ?? '').toLowerCase()) && (!q.get('course') || f.course === code(q.get('course')))) });
    if ((x = m(/library\/files\/([^/]+)$/))) { const f = s.files.find((y) => y.id === x[0]); if (!f) return no(404, 'not_found', 'This file is not published any more'); if (!s.courses.some((c) => c.code === code(b.course))) return no(400, 'invalid_request', 'This course is not on the list', 'Add the course first.'); Object.assign(f, { course: code(b.course), year: b.year, ...(b.exam ? { exam_type: b.exam } : {}) }); return ok(); }
    if (path === `${L}/changes`) return ok({ items: s.changes });
    return no(404, 'not_found', 'Not found');
  }
  const sec = (m) => Math.floor(Date.now() / 1000) - m * 60;
  s.bahn = { online: 2, waiting: [{ domain: 'leetcode.com', people: 9, reporters: 4, visitors: 7, refused: 0, reasons: ['Needed for placement practice', 'Very slow in the hostel'] }, { domain: 'game-mods.example', people: 2, reporters: 1, visitors: 1, refused: 2, reasons: [] }],
    decided: [{ domain: 'kaggle.com', by: 'staff:mod@example.test', what: 'added', at: sec(90) }], fast: [{ domain: 'kaggle.com', note: 'approved from reports' }, { domain: 'github.com', note: '' }], blocked: [{ domain: 'bad.example', note: 'refused 3 times by moderators' }],
    people: [{ id: 4, name: 'Asha Verma', email: 'asha@example.test', role: 'student', kind: 'laptop', device: 'ThinkPad', since: sec(50), until: sec(-190) }], times: [{ id: 2, name: 'Ravi Iyer', email: 'ravi@example.test', hours: 3, reason: 'Project submission tonight', at: sec(12) }] };
  function bahn(method, path, q, b, who) {
    if (path === '/v1/moderation/summary') return ok({ app: 'authbahn', items: [{ label: 'Blocked sites reported', kind: 'sites', waiting: s.bahn.waiting.length, oldest_at: new Date(Date.now() - 36e5).toISOString(), path: '/portal/review' }] });
    if (path !== '/v1/moderation/authbahn') return no(404, 'not_found', 'Not found');
    const admin = who.roles.includes('admin'), B = s.bahn; if (method === 'GET') return ok(admin ? B : { ...B, people: [], times: [] });
    if (!['add', 'refuse'].includes(b.do) && !admin) return no(403, 'forbidden', 'Admins only');
    if (['add', 'refuse', 'block'].includes(b.do) && !/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(b.target)) return no(422, 'bad_domain', 'This is not the name of a website.');
    const drop = (k, f) => { B[k] = B[k].filter((x) => String(x[f]) !== b.target); };
    if (b.do === 'add' || b.do === 'refuse') { drop('waiting', 'domain'); B.decided.unshift({ domain: b.target, by: 'staff:you', what: b.do === 'add' ? 'added' : 'refused', at: sec(0) }); if (b.do === 'add') B.fast.unshift({ domain: b.target, note: 'approved from reports' }); }
    if (b.do === 'block') { drop('fast', 'domain'); B.blocked.unshift({ domain: b.target, note: b.note }); } if (b.do === 'unfast') drop('fast', 'domain'); if (b.do === 'unblock') drop('blocked', 'domain'); if (b.do === 'end') drop('people', 'id'); if (b.do.startsWith('time')) drop('times', 'id');
    return ok({ ok: true });
  }
  function rentals(method, path, q, b, who) {
    const admin = who.roles.includes('admin'), m = (re) => re.exec(path)?.slice(1);
    if (path === '/v1/moderation/summary') return ok({ app: 'rental-service', items: [...(admin ? [{ kind: 'problems', label: 'Rentals with a problem', waiting: 1, oldest_at: ago(90), path: '/admin?problems=1' }] : []), { kind: 'listings', label: 'Listings waiting', waiting: 0, oldest_at: null, path: '/hosting' }] });
    if (path === '/v1/moderation/listings') return ok({ items: s.listings });
    let x;
    if ((x = m(/^\/v1\/moderation\/listings\/([^/]+)$/))) { if (b.decision !== 'take_down') return no(400, 'invalid_request', 'decision must be take_down'); if ((b.reason ?? '').length < 5) return no(400, 'invalid_request', 'A reason is required'); if (!s.listings.some((l) => l.id === x[0])) return no(404, 'unknown_listing', 'No such listing'); s.listings = s.listings.filter((l) => l.id !== x[0]); return ok({ id: x[0], state: 'refused' }); }
    if (!admin) return no(403, 'forbidden', 'For admins only');
    if (method !== 'GET' && s.freshNeeded && !(Date.now() / 1000 - who.auth_time < 600)) return no(403, 'fresh_sign_in_required', 'Please confirm your identity again');
    if (path === '/v1/admin/rentals') return ok({ items: s.rentals.filter((r) => (!q.get('state') || r.state === q.get('state')) && (!q.get('backend') || r.backend === q.get('backend')) && (!q.get('owner') || r.owner_sub === q.get('owner')) && (!q.get('problems') || r.problem)), problems: s.rentals.filter((r) => r.problem).length, counts: {} });
    if ((x = m(/^\/v1\/admin\/rentals\/([^/]+)\/(stop|unlock|delete)$/))) { const r = s.rentals.find((y) => y.id === x[0]); if (!r) return no(404, 'unknown_rental', 'No such rental'); if (x[1] !== 'unlock' && (b.reason ?? '').length < 3) return no(400, 'invalid_request', 'A reason is required'); if (x[1] === 'stop') Object.assign(r, { state: 'stopping', locked: true, problem: null, can: [] }); else if (x[1] === 'unlock') Object.assign(r, { locked: false, can: ['delete'] }); else s.rentals = s.rentals.filter((y) => y !== r); return ok(); }
    if (path === '/v1/admin/reports') return ok({ items: s.reports.filter((r) => r.state === q.get('state')) });
    if ((x = m(/^\/v1\/admin\/reports\/([^/]+)$/))) { const r = s.reports.find((y) => y.id === x[0]); if (!r) return no(404, 'unknown_report', 'No such report'); Object.assign(r, { state: b.do === 'dismiss' ? 'dismissed' : 'resolved', resolution: b.note }); return ok(); }
    const all = () => ok({ plans: s.plans, services: s.services, limits: s.limits });
    if (path === '/v1/admin/settings') return all();
    if ((x = m(/^\/v1\/admin\/plans\/([^/]+)$/))) { const p = s.plans.find((y) => y.slug === x[0]); if (!p) return no(404, 'unknown_plan', 'No such plan'); if (b.memory_mib < 64) return no(400, 'invalid_request', 'Please check the form', 'Memory must be a whole number from 64 to 32768.'); Object.assign(p, b); return all(); }
    if ((x = m(/^\/v1\/admin\/services\/([^/]+)$/))) { Object.assign(s.services.find((y) => y.backend === x[0]), b); return all(); }
    if (path === '/v1/admin/limits') { Object.assign(s.limits, b); return all(); }
    if (path === '/v1/admin/controls') { if (method === 'POST') { const c = s.controls.find((y) => y.scope === b.scope); if (b.do !== 'open' && (b.reason ?? '').length < 3) return no(400, 'invalid_request', 'A reason is required'); Object.assign(c, { paused: b.do !== 'open', reason: b.do === 'open' ? '' : b.reason, since: b.do === 'open' ? null : ago(0) }); } return ok({ items: s.controls }); }
    return no(404, 'not_found', 'Not found');
  }
  /** One server for each app: handler('content-portal') and handler('rental-service'). */
  s.handler = (id, read) => async (req, res) => {
    let raw = ''; for await (const p of req) raw += p;
    if (id === 'content-portal' && /^\/(moderate|assets|items)\b/.test(req.url)) {
      const who = read((req.headers.authorization ?? '').replace(/^Bearer /, '')), word = req.headers['x-portal-csrf']; s.calls.push({ app: id, method: req.method, path: req.url.split('?')[0], query: '', body: Object.fromEntries(new URLSearchParams(raw)), sub: who?.sub, word, cookie: req.headers.cookie, encoding: req.headers['accept-encoding'] });
      const spoil = s.spoil?.(req.method, req.url.split('?')[0]); if (spoil) { res.writeHead(spoil.status, spoil.headers ?? { 'content-type': 'text/html' }); return res.end(spoil.text ?? ''); }
      if (req.url.startsWith('/assets/')) { res.writeHead(200, { 'content-type': 'text/javascript' }); return res.end('/* library */'); }
      if (!who || who.acr !== 'urn:crisper:mfa') { res.writeHead(403, { 'content-type': 'text/html' }); return res.end(''); }
      if (req.method === 'POST') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end('{"ok":true}'); }
      if (/\/(file|thumb)$/.test(req.url.split('?')[0])) { res.writeHead(req.headers.range ? 206 : 200, { 'content-type': 'application/pdf', 'content-range': 'bytes 0-3/9' }); return res.end('%PDF'); }
      if (/\/(panel|strip)$/.test(req.url)) { res.writeHead(200, { 'content-type': 'text/html' }); return res.end('<p>panel <a href="/items/7">there</a></p>'); }
      res.writeHead(200, { 'content-type': 'text/html' }); return res.end(`<!doctype html><html><head><!--portal:head--></head><body><!--portal:top--><main><!--portal:tabs--><h1>Manage requests</h1><i id="mod" data-csrf="${word}" data-until="<!--portal:until-->"></i></main><!--portal:bottom--></body></html>`);
    }
    const u = new URL(req.url, 'http://x'), who = read((req.headers.authorization ?? '').replace(/^Bearer /, '')), body = raw ? JSON.parse(raw) : {};
    s.calls.push({ app: id, method: req.method, path: u.pathname, query: u.search, body, sub: who?.sub });
    const r = s.spoil?.(req.method, u.pathname) ?? (!who ? no(401, 'unauthorized', 'No token') : !who.roles?.some((x) => x === 'admin' || x === 'moderator') || who.acr !== 'urn:crisper:mfa' ? no(403, 'forbidden', 'Moderators only') : (id === 'authbahn' ? bahn : id === 'content-portal' ? library : rentals)(req.method, u.pathname, u.searchParams, body, who));
    res.writeHead(r.status, { 'content-type': 'application/json' }); res.end(JSON.stringify(r.body));
  };
  return s;
}
