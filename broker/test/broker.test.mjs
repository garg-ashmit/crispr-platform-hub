// All tests of the message system, on a real broker, with the same client library as the apps (amqplib). Run by run.sh, in this order.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { readFileSync, readdirSync, statSync, existsSync, writeFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import amqp from 'amqplib';

const DIR = fileURLToPath(new URL('..', import.meta.url));
const C = 'crisper-shared-rabbitmq-1';
const EVENTS = 'crisper.events', DLX = 'crisper.dlx';
let printed = '';                                                   // everything any script printed: test 7 looks for secrets in it
const run = (file, args = [], env = {}) => {
  const r = spawnSync(file, args, { cwd: DIR, encoding: 'utf8', timeout: 200000, env: { ...process.env, ...env } });
  printed += r.stdout + r.stderr;
  return { code: r.status, out: r.stdout + r.stderr };
};
const ok = (file, args, env) => { const r = run(file, args, env); assert.equal(r.code, 0, r.out); return r.out; };
const ctl = (...a) => execFileSync('docker', ['exec', C, 'rabbitmqctl', '-q', ...a], { encoding: 'utf8' });

/** apps.conf, read by this test on its own (not with the scripts' code). */
const words = readFileSync(`${DIR}apps.conf`, 'utf8').split('\n').filter((l) => l.trim() && !l.startsWith('#')).map((l) => l.trim().split(/\s+/));
const APPS = words.filter((w) => w[0] === 'send').map(([, name, ...keys]) => ({
  name, sends: keys.filter((k) => k !== '-'),
  queues: words.filter((w) => w[0] === 'hear' && w[1] === name).map(([, , q, retry, how, ...hears]) => ({ q, retry: retry === '-' ? 0 : Number(retry), listens: how === 'listens', hears, x: `${q.split('.')[0]}.retry` })),
}));
const app = (n) => APPS.find((a) => a.name === n);
const QUEUES = APPS.flatMap((a) => a.queues.map((q) => ({ ...q, app: a.name })));
const KEYS = ['user.registered', 'user.verified', 'user.deleted', 'token.earned', 'token.spent', 'upload.received', 'upload.approved', 'upload.rejected', 'upload.prepared', 'upload.failed',
  'rental.lifecycle_changed', 'rental.state_changed', 'email.requested'];
const NAMES = QUEUES.flatMap((q) => [q.q, `${q.q}.dlq`, ...(q.retry ? [`${q.q}.retry`] : [])]);                    // every queue there is
const EXCHANGES = [EVENTS, DLX, ...QUEUES.filter((q) => q.retry).map((q) => q.x)];                                     // every exchange of ours

const secrets = new Set();
const password = (n) => { const p = readFileSync(`${DIR}secrets/${n}.amqp`, 'utf8').trim(); secrets.add(p); return p; };
const open = new Set();
async function connect(user, pw = password(user)) {
  const c = await amqp.connect(`amqp://${user}:${pw}@127.0.0.1:5672/?heartbeat=0`);          // this test runs programs and waits for them: it could not answer heartbeats meanwhile
  c.on('error', () => {}); open.add(c); c.on('close', () => open.delete(c));
  return c;
}
/** Does something on a channel of its own; gives back 'ok' or the broker's error code. */
async function attempt(conn, work) {
  const ch = await conn.createConfirmChannel();
  let code; ch.on('error', (e) => { code = e.code; });
  try { await work(ch); await ch.waitForConfirms(); await ch.close(); return 'ok'; }
  catch (e) { for (let i = 0; i < 20 && !code; i++) await sleep(25); return code ?? e.code ?? String(e); }
}
const refused = async (conn, what, work) => assert.equal(await attempt(conn, work), 403, `must be refused: ${what}`);
const works = async (conn, what, work) => assert.equal(await attempt(conn, work), 'ok', `must work: ${what}`);

/** What an app may do when it starts: look whether everything is there. It creates nothing. */
async function look(ch, a) {
  if (a.sends.length) await ch.checkExchange(EVENTS);
  for (const q of a.queues) { for (const n of [q.q, `${q.q}.dlq`, ...(q.retry ? [`${q.q}.retry`] : [])]) await ch.checkQueue(n); if (q.retry) await ch.checkExchange(q.x); }
}
const envelope = (type, id = crypto.randomUUID()) => Buffer.from(JSON.stringify({ id, type, version: 1, occurred_at: new Date().toISOString(), producer: 'test', data: {} }));
const count = (q) => Number(ctl('list_queues', '--no-table-headers', 'name', 'messages').split('\n').find((l) => l.startsWith(`${q}\t`))?.split('\t')[1] ?? -1);
async function until(what, f, ms = 15000) { for (const end = Date.now() + ms; ;) { if (await f()) return; assert.ok(Date.now() < end, `did not happen: ${what}`); await sleep(100); } }
const conns = {};
async function purgeAll() { const op = await conns.operator.createChannel(); for (const l of NAMES) await op.purgeQueue(l); await op.close(); }

before(async () => {
  ok('./up.sh');
  for (const a of APPS) ok('./init-broker.sh', [a.name]);
  for (const a of APPS) conns[a.name] = await connect(a.name);
  conns.operator = await connect('operator');
});
after(async () => { for (const c of open) await c.close().catch(() => {}); });

test('0  the exchanges exist before any app has started; the broker listens on one address only', { timeout: 240000 }, () => {
  assert.match(ctl('list_exchanges', 'name', 'type', 'durable'), /crisper\.events\ttopic\ttrue/);
  assert.match(ctl('list_exchanges', 'name', 'type', 'durable'), /crisper\.dlx\ttopic\ttrue/);
  assert.equal(execFileSync('docker', ['port', C], { encoding: 'utf8' }).trim(), '5672/tcp -> 127.0.0.1:5672');
});

test('0b up.sh refuses to open the broker to everybody', { timeout: 240000 }, () => {
  const before = readFileSync(`${DIR}.env`, 'utf8');
  for (const bad of ['0.0.0.0', '::', '203.0.113.5', '10.0.0.1:1', 'x']) { const r = run('./up.sh', [], { BIND_ADDR: bad }); assert.notEqual(r.code, 0, bad); }
  assert.equal(readFileSync(`${DIR}.env`, 'utf8'), before, 'a refused address must not be remembered');
});

test('1  every app can do exactly what the table says, and everything is there before the app starts', { timeout: 240000 }, async () => {
  assert.deepEqual(ctl('list_queues', '--no-table-headers', 'name').split('\n').filter(Boolean).sort(), [...NAMES].sort());
  for (const a of APPS) await works(conns[a.name], `${a.name} finds what it needs`, (ch) => look(ch, a));
  for (const s of APPS) for (const k of s.sends) {
    await purgeAll();
    await works(conns[s.name], `${s.name} sends ${k}`, async (ch) => { ch.publish(EVENTS, k, envelope(k), { persistent: true }); });
    for (const q of QUEUES) assert.equal(count(q.q), q.hears.includes(k) ? 1 : 0, `${k} in ${q.q}`);
  }
  for (const a of APPS) for (const q of a.queues) await works(conns[a.name], `${a.name} listens to ${q.q}`, async (ch) => { await ch.consume(q.q, () => {}); await ch.get(q.q); });
  await purgeAll();
});

test('2a refused: sending any routing key that is not its own', { timeout: 240000 }, async () => {
  for (const a of APPS) for (const k of [...KEYS, 'token.earned.x', 'x', '', '#', 'user.*'].filter((k) => !a.sends.includes(k)))
    await refused(conns[a.name], `${a.name} sends "${k}"`, async (ch) => { ch.publish(EVENTS, k, envelope(k)); });
});

test('2b refused: every binding, also to its own queue, also its own keys, wildcards and dead letters', { timeout: 240000 }, async () => {
  for (const a of APPS) for (const q of a.queues) {
    for (const k of [...KEYS, '#', '*.*']) await refused(conns[a.name], `${a.name} binds "${k}"`, (ch) => ch.bindQueue(q.q, EVENTS, k));
    for (const k of ['#', `${q.q}.dead`]) await refused(conns[a.name], `${a.name} binds dead letters "${k}"`, (ch) => ch.bindQueue(q.q, DLX, k));
    await refused(conns[a.name], `${a.name} unbinds its queue`, (ch) => ch.unbindQueue(q.q, EVENTS, q.hears[0]));
  }
});

test('2c refused: every touch of what belongs to another app', { timeout: 240000 }, async () => {
  for (const a of APPS) {
    const me = conns[a.name], mine = a.queues.flatMap((q) => [q.q, `${q.q}.retry`, `${q.q}.dlq`]);
    for (const q of NAMES.filter((n) => !mine.includes(n))) {
      await refused(me, `${a.name} looks at ${q}`, (ch) => ch.checkQueue(q));
      await refused(me, `${a.name} reads ${q}`, (ch) => ch.get(q));
      await refused(me, `${a.name} consumes ${q}`, (ch) => ch.consume(q, () => {}));
      await refused(me, `${a.name} empties ${q}`, (ch) => ch.purgeQueue(q));
    }
    for (const x of [DLX, ...EXCHANGES.slice(2).filter((x) => !a.queues.some((q) => q.retry && q.x === x))])
      for (const k of ['crisper-one-inbox.events', 'crisper-one-inbox.events.dead', 'x']) await refused(me, `${a.name} writes to ${x}`, async (ch) => { ch.publish(x, k, envelope(FORGED)); });
  }
});

test('2d refused: the default exchange and the built-in ones', { timeout: 240000 }, async () => {
  for (const a of APPS) {
    for (const q of NAMES) await refused(conns[a.name], `${a.name} writes to ${q} through the default exchange`, async (ch) => { ch.sendToQueue(q, envelope('x')); });
    for (const x of ['amq.topic', 'amq.direct', 'amq.fanout', 'amq.headers', 'amq.rabbitmq.trace']) await refused(conns[a.name], `${a.name} writes to ${x}`, async (ch) => { ch.publish(x, 'k', envelope('x')); });
  }
});

test('2e refused: creating or deleting anything at all, its own names too', { timeout: 240000 }, async () => {
  for (const a of APPS) {
    const me = conns[a.name];
    for (const n of [...NAMES, `${a.name}.new`, `${a.name}.events`, 'x', '']) {
      await refused(me, `${a.name} makes the queue "${n}"`, (ch) => ch.assertQueue(n, { durable: true }));
      if (NAMES.includes(n)) await refused(me, `${a.name} deletes ${n}`, (ch) => ch.deleteQueue(n));
    }
    for (const n of [...EXCHANGES, `${a.name}.new`, `${a.name}.retry2`]) {
      for (const type of ['topic', 'direct', 'fanout']) await refused(me, `${a.name} makes the exchange ${n}`, (ch) => ch.assertExchange(n, type, { durable: true }));
      if (EXCHANGES.includes(n)) await refused(me, `${a.name} deletes ${n}`, (ch) => ch.deleteExchange(n));
    }
  }
  assert.deepEqual(ctl('list_queues', '--no-table-headers', 'name').split('\n').filter(Boolean).sort(), [...NAMES].sort(), 'nothing is gone, nothing is new');
});

// ---- ways AROUND the routing keys: RabbitMQ checks the key when a client publishes, not when one exchange hands a message to another ----
const FORGED = 'token.earned';
/** Runs an attack of an app and says whether anything reached a queue of ANOTHER app. */
async function forged(attack, name = '') {
  await purgeAll();
  await attack(); await sleep(150);
  const ch = await conns.operator.createChannel(); let n = 0;
  for (const q of QUEUES.filter((x) => x.app !== name)) for (const x of [q.q, `${q.q}.dlq`]) n += (await ch.checkQueue(x)).messageCount;
  await ch.close();
  return n > 0;
}
/** target = an exchange the app may write to. */
const attacks = (me, p, target) => ({
  'binds the target to an exchange of its own': () => attempt(me, async (ch) => {
    await ch.assertExchange(`${p}.t1`, 'fanout'); await ch.bindExchange(target, `${p}.t1`, ''); ch.publish(`${p}.t1`, FORGED, envelope(FORGED)); }),
  'names the target as alternate exchange': () => attempt(me, async (ch) => {
    await ch.assertExchange(`${p}.t2`, 'topic', { alternateExchange: target }); ch.publish(`${p}.t2`, FORGED, envelope(FORGED)); }),
  'names the target as dead-letter exchange': () => attempt(me, async (ch) => {
    await ch.assertQueue(`${p}.t4`, { arguments: { 'x-dead-letter-exchange': target, 'x-message-ttl': 1 } }); ch.publish(target, FORGED, envelope(FORGED)); }),
  'adds the key in the CC and BCC headers': () => attempt(me, async (ch) => { ch.publish(target, app(p).sends[0] ?? app(p).queues[0].q, envelope(FORGED), { CC: [FORGED], BCC: [FORGED] }); }),
});

test('2f refused: every known detour to a foreign event, for every app but the rightful sender', { timeout: 240000 }, async () => {
  const op = await conns.operator.createConfirmChannel();
  assert.equal(await forged(async () => { op.publish(EVENTS, FORGED, envelope(FORGED)); await op.waitForConfirms(); }), true, 'the alarm of this test works'); await op.close();
  for (const a of APPS.filter((x) => !x.sends.includes(FORGED))) {
    const me = conns[a.name], own = a.queues.filter((q) => q.retry).map((q) => q.x);
    for (const target of [EVENTS, ...own]) for (const [what, attack] of Object.entries(attacks(me, a.name, target))) assert.equal(await forged(attack, a.name), false, `${a.name} ${what} (${target})`);
    // with only the exchanges that exist: hand its own retry exchange, or any other, on to crisper.events
    for (const source of EXCHANGES) assert.equal(await forged(() => attempt(me, async (ch) => { await ch.bindExchange(EVENTS, source, FORGED); ch.publish(own[0] ?? EVENTS, FORGED, envelope(FORGED)); }), a.name), false, `${a.name}: ${source} -> crisper.events`);
    for (const x of own) await refused(me, `${a.name} hands crisper.events on to ${x}`, (ch) => ch.bindExchange(x, EVENTS, FORGED));
  }
  assert.ok(!ctl('list_exchanges', 'name').match(/\.t\d/)); await purgeAll();
});

test('2g the inbox and campus-drop can never send; guest, no name and a wrong password are refused; every "configure" right is empty', { timeout: 240000 }, async () => {
  for (const n of ['crisper-one-inbox', 'campus-drop']) for (const k of KEYS) await refused(conns[n], `${n} sends ${k}`, async (ch) => { ch.publish(EVENTS, k, envelope(k)); });
  await assert.rejects(connect('guest', 'guest'), /ACCESS_REFUSED|403/);
  await assert.rejects(connect('crisper-one', 'wrong'), /ACCESS_REFUSED|403/);
  await assert.rejects(amqp.connect('amqp://127.0.0.1:5672/', { credentials: { mechanism: 'ANONYMOUS', response: () => Buffer.from('') } }), 'a login without a name');
  assert.deepEqual(ctl('list_users', '--no-table-headers').split('\n').filter(Boolean).map((l) => l.split('\t')[0]).sort(), [...APPS.map((a) => a.name), 'operator'].sort());
  for (const l of ctl('list_permissions', '-p', '/', '--no-table-headers').split('\n').filter(Boolean).map((x) => x.split('\t'))) if (l[0] !== 'operator') assert.equal(l[1], '^(?!)', l[0]);
});

test('3  a message waits while its listener is down and arrives afterwards', { timeout: 240000 }, async () => {
  await purgeAll();
  const id = crypto.randomUUID();
  await works(conns['crisper-one'], 'send', async (ch) => { ch.publish(EVENTS, 'user.deleted', envelope('user.deleted', id), { persistent: true }); });
  for (const q of ['content-portal.events', 'rental-service.events', 'game-lobbies.events', 'campus-drop.events']) {
    const ch = await conns[q.split('.')[0]].createChannel();
    const got = await new Promise((r) => ch.consume(q, (m) => { ch.ack(m); r(m); }));
    assert.equal(JSON.parse(got.content).id, id); await ch.close();
  }
  await purgeAll();
});

test('4  a message goes through the retry queue and comes back; a broken one lands in the dead-letter queue', { timeout: 500000 }, async () => {
  await purgeAll();
  for (const { q, x, retry, hears, app: name } of QUEUES) {
    await purgeAll();
    const ch = await conns[name].createConfirmChannel(), id = crypto.randomUUID();
    const got = []; let wake; const next = async () => { while (!got.length) await new Promise((r) => { wake = r; }); return got.shift(); };
    await ch.consume(q, (m) => { got.push(m); wake?.(); });
    const op = await conns.operator.createConfirmChannel(); op.publish(EVENTS, hears[0], envelope(hears[0], id), { persistent: true }); await op.waitForConfirms(); await op.close();
    let m = await next();
    if (retry) {
      const t = Date.now();
      ch.publish(x, `${q}.retry`, m.content, { mandatory: true, persistent: true, headers: { 'x-attempts': 1 } }); await ch.waitForConfirms(); ch.ack(m);
      m = await next();
      assert.equal(m.properties.headers['x-attempts'], 1); assert.ok(Date.now() - t >= retry - 100 && Date.now() - t < retry + 10000, 'it waited as long as apps.conf says');
    }
    assert.equal(JSON.parse(m.content).id, id);
    ch.nack(m, false, false);
    await until(`dead letter in ${q}.dlq`, () => count(`${q}.dlq`) === 1);
    await ch.close();
  }
});

test('4b dlq.py shows, moves back (with all attempts again) and deletes; it never loses one', { timeout: 240000 }, async () => {
  const q = 'content-portal.events'; await purgeAll();
  for (const n of ['content-portal', 'campus-drop']) {          // both apps give up on a message that already failed four times
    await works(conns[n], 'a message that failed', async (ch) => { ch.publish(`${n}.retry`, `${n}.events`, envelope('user.deleted'), { persistent: true, headers: { 'x-attempts': 4 } }); });
    const ch = await conns[n].createChannel(); ch.nack(await ch.get(`${n}.events`), false, false); await ch.close(); await until('dead letter', () => count(`${n}.events.dlq`) === 1);
  }
  const shown = ok('./dlq.py', ['show', `${q}.dlq`]);
  assert.match(shown, /1 message\(s\)/); assert.match(shown, /why: rejected/);
  assert.equal(count(`${q}.dlq`), 1, 'showing changes nothing');
  ok('./dlq.py', ['back', `${q}.dlq`, '--all']);
  await until('back in its queue', () => count(q) === 1); assert.equal(count(`${q}.dlq`), 0);
  const ch = await conns['content-portal'].createChannel(); const m = await ch.get(q);
  assert.equal(m.properties.headers?.['x-attempts'], undefined); assert.equal(m.properties.deliveryMode, 2); ch.ack(m); await ch.close();
  const id = ok('./dlq.py', ['show', 'campus-drop.events.dlq']).match(/id ([0-9a-f-]{36})/)[1];
  assert.notEqual(run('./dlq.py', ['drop', 'campus-drop.events.dlq', 'another-id']).code, 0); assert.equal(count('campus-drop.events.dlq'), 1);
  ok('./dlq.py', ['drop', 'campus-drop.events.dlq', id]); assert.equal(count('campus-drop.events.dlq'), 0);
  // the queue it came from is gone: the message must stay
  const op = await conns.operator.createConfirmChannel();
  await op.assertQueue('gone.dlq', { durable: true }); op.sendToQueue('gone.dlq', envelope('x')); await op.waitForConfirms();
  assert.notEqual(run('./dlq.py', ['back', 'gone.dlq', '--all']).code, 0); assert.equal(count('gone.dlq'), 1);
  await op.deleteQueue('gone.dlq'); await op.close();
  await purgeAll();
});

test('5  limits: a full dead-letter queue drops its oldest and stops nobody; large messages and too many connections are refused', { timeout: 240000 }, async () => {
  await purgeAll();
  const op = await conns.operator.createConfirmChannel();
  for (let i = 0; i < 10200; i++) op.sendToQueue('game-lobbies.events.dlq', envelope('x', String(i)));
  await op.waitForConfirms();
  assert.equal(count('game-lobbies.events.dlq'), 10000);
  const oldest = await op.get('game-lobbies.events.dlq'); assert.equal(JSON.parse(oldest.content).id, '200'); op.nack(oldest);
  await works(conns['crisper-one'], 'others go on', async (ch) => { ch.publish(EVENTS, 'user.deleted', envelope('user.deleted'), { persistent: true }); });
  await until('it arrives', () => count('campus-drop.events') === 1);
  await op.purgeQueue('game-lobbies.events.dlq');
  await op.close(); await purgeAll();
  assert.match(ctl('list_operator_policies'), /dead-letters.*2592000000/, 'dead letters live 30 days');
  assert.notEqual(await attempt(conns['crisper-one'], async (ch) => { ch.publish(EVENTS, 'user.deleted', Buffer.alloc(300_000)); }), 'ok');
  // an app that opens more and more connections stops at 20, and the others do not notice
  let n = 0; const mine = [];
  for (let i = 0; i < 30; i++) try { mine.push(await connect('campus-drop')); n++; } catch { /* refused */ }
  assert.equal(n, 19, '20 with the one that was open');
  await (await connect('crisper-one')).close();
  for (const c of mine) await c.close();
});

test('5b a memory or disk alarm: senders wait, listeners go on, check.sh says so', { timeout: 240000 }, async () => {
  await purgeAll();
  const c = await connect('crisper-one');
  try {
    ctl('set_disk_free_limit', '100000000000000'); await sleep(12000);
    const ch = await c.createConfirmChannel(); let confirmed = false;
    ch.publish(EVENTS, 'user.deleted', envelope('user.deleted'), { persistent: true }, () => { confirmed = true; });
    await sleep(2000); assert.equal(confirmed, false, 'the sender waits');
    const l = await conns['campus-drop'].createChannel(); await l.get('campus-drop.events'); await l.close();          // a listener is served
    assert.match(run('./check.sh').out, /PROBLEM: memory or disk alarm/);
    ctl('set_disk_free_limit', '2GB'); await until('the sender goes on by itself', () => confirmed, 60000);
  } finally { ctl('set_disk_free_limit', '2GB'); await c.close(); }
  await sleep(1000); await purgeAll();
});


test('5c check.sh: OK when all is well, and it names every fault', { timeout: 500000 }, async () => {
  await purgeAll();
  const consumers = {};
  for (const { q, app: name } of QUEUES.filter((x) => x.listens)) { consumers[q] = await conns[name].createChannel(); await consumers[q].consume(q, (m) => m && consumers[q].ack(m)); }
  const env = { CHECK_GAP: '0' };
  assert.match(ok('./check.sh', [], env), /^OK: /);
  await consumers['campus-drop.events'].close();
  assert.match(run('./check.sh', [], env).out, /nobody listens to campus-drop\.events/);
  const send = async (n) => { const ch = await conns['crisper-one'].createConfirmChannel(); for (let i = 0; i < n; i++) ch.publish(EVENTS, 'user.deleted', envelope('user.deleted'), { persistent: true }); await ch.waitForConfirms(); await ch.close(); await sleep(300); };
  await send(1); run('./check.sh', [], env); await send(1); run('./check.sh', [], env); await send(1);
  assert.match(run('./check.sh', [], env).out, /campus-drop\.events grows: 1, 2, 3/);
  assert.match(run('./check.sh', [], { ...env, MAX_WAITING: '2' }).out, /3 messages wait in campus-drop\.events/);
  const ch = await conns['campus-drop'].createChannel(); ch.nack(await ch.get('campus-drop.events'), false, false); await ch.purgeQueue('campus-drop.events'); await ch.close(); await sleep(300);
  const r = run('./check.sh', [], env); assert.notEqual(r.code, 0); assert.match(r.out, /1 message\(s\) in the dead-letter queue campus-drop\.events\.dlq/);
  ok('./dlq.py', ['drop', 'campus-drop.events.dlq', '--all']);
  const op = await conns.operator.createChannel();
  await op.unbindQueue('campus-drop.events', EVENTS, 'user.deleted');
  assert.match(run('./check.sh', [], env).out, /campus-drop\.events does not get user\.deleted from crisper\.events/);
  await op.bindQueue('campus-drop.events', EVENTS, 'token.earned');
  assert.match(run('./check.sh', [], env).out, /campus-drop\.events gets token\.earned from crisper\.events, which is not in apps\.conf/);
  ok('./init-broker.sh', ['campus-drop']);                                                       // repairs both
  assert.doesNotMatch(run('./check.sh', [], env).out, /apps\.conf|does not get/);
  await op.assertQueue('left.over'); assert.match(run('./check.sh', [], env).out, /queue left\.over is not in apps\.conf/); await op.deleteQueue('left.over');
  await op.deleteQueue('campus-drop.events.retry'); assert.match(run('./check.sh', [], env).out, /queue campus-drop\.events\.retry is missing/);
  // somebody (only the operator can) deletes a shared exchange: RabbitMQ forgets the topic rights and the bindings. check.sh sees it, up.sh repairs all of it, no app has to restart
  await op.deleteExchange(EVENTS); await op.deleteExchange(DLX);
  assert.match(run('./check.sh', [], env).out, /exchange crisper\.events is missing[^]*exchange crisper\.dlx is missing[^]*the rights of game-lobbies are not those of apps\.conf/);
  await op.close(); ok('./up.sh');
  for (const a of APPS) conns[a.name] = await connect(a.name);                                   // new rights: RabbitMQ closed the old connections
  await refused(conns['game-lobbies'], 'after up.sh', async (x) => { x.publish(EVENTS, FORGED, envelope(FORGED)); });
  await works(conns['crisper-one'], 'send', async (x) => { x.publish(EVENTS, 'user.deleted', envelope('user.deleted'), { persistent: true }); });
  assert.equal(count('campus-drop.events'), 1);
  assert.doesNotMatch(run('./check.sh', [], env).out, /rights|missing|does not get|apps\.conf/);
  assert.match(ok('./check.sh', ['--metrics']), /rabbitmq_detailed_queue_messages/);
  for (const c of Object.values(consumers)) await c.close().catch(() => {});
  await purgeAll();
});

test('5d changing a queue (another retry time) loses no message, also when it stops half way; an event taken out of the table is no longer delivered', { timeout: 600000 }, async () => {
  await purgeAll();
  const file = `${DIR}apps.conf`, before = readFileSync(file, 'utf8'), q = 'campus-drop.events';
  const edit = (from, to) => { const s = readFileSync(file, 'utf8'); assert.ok(from.test(s)); writeFileSync(file, s.replace(from, to)); };
  const send = async (ids) => works(conns['crisper-one'], 'send', async (ch) => { for (const id of ids) ch.publish(EVENTS, 'user.deleted', envelope('user.deleted', id), { persistent: true }); });
  const ids = async () => { const ch = await conns.operator.createChannel(); const r = new Set(); for (let m; (m = await ch.get(q));) r.add(JSON.parse(m.content).id); await ch.close(); return r; };   // not confirmed: they stay
  const settings = () => ctl('list_queues', '--no-table-headers', 'name', 'arguments').split('\n').find((l) => l.startsWith(`${q}.retry\t`));
  try {
    const all = Array.from({ length: 60 }, () => crypto.randomUUID());
    await send(all.slice(0, 20));
    await works(conns['campus-drop'], 'one waits in the retry queue', async (ch) => { const m = await ch.get(q); ch.publish('campus-drop.retry', `${q}.retry`, m.content, { persistent: true, headers: { 'x-attempts': 4 } }); await ch.waitForConfirms(); ch.ack(m); });
    edit(/(hear +campus-drop +campus-drop\.events +)30000/, '$160000');
    const r = run('./init-broker.sh', ['campus-drop']); assert.notEqual(r.code, 0); assert.match(r.out, /other settings than apps\.conf says.*queues\.py change campus-drop\.events/);
    const busy = await conns['campus-drop'].createChannel(); await busy.consume(q, () => {});
    assert.match(run('./queues.py', ['change', q]).out, /still listens.*Nothing changed/); await busy.close();
    // events keep coming while it is changed
    const sender = (async () => { for (let i = 20; i < 40; i++) { await send([all[i]]); await sleep(100); } })();
    const child = spawn('./queues.py', ['change', q], { cwd: DIR }); let out = ''; child.stdout.on('data', (d) => { out += d; }); child.stderr.on('data', (d) => { out += d; });
    const code = await new Promise((done) => child.on('close', done)); printed += out; assert.equal(code, 0, out); await sender;
    assert.match(settings(), /60000/); assert.equal(count(`${q}.hold`), -1);
    assert.deepEqual([...await ids()].sort(), all.slice(0, 40).sort());
    // stopped at different moments, then run again
    for (const [i, ms] of [150, 400, 700, 1000, 1400].entries()) {
      edit(/(hear +campus-drop +campus-drop\.events +)\d+/, `$1${61000 + i}`);
      await send(all.slice(40 + i * 4, 44 + i * 4));
      const c = spawn('./queues.py', ['change', q], { cwd: DIR, stdio: 'ignore' }); await sleep(ms); c.kill('SIGKILL'); await sleep(100);
      ok('./queues.py', ['change', q]);
      assert.match(settings(), new RegExp(String(61000 + i)));
      const have = await ids(); for (const id of all.slice(0, 44 + i * 4)) assert.ok(have.has(id), `lost after a stop at ${ms} ms`);
    }
    // one event less
    edit(/rental\.state_changed user\.deleted/, 'user.deleted');
    assert.match(ok('./init-broker.sh', ['rental-service']), /rental-service\.events no longer gets rental\.state_changed/);
    await purgeAll(); await works(conns['game-lobbies'], 'send', async (ch) => { ch.publish(EVENTS, 'rental.state_changed', envelope('x')); }); assert.equal(count('rental-service.events'), 0);
  } finally { writeFileSync(file, before); }
  ok('./queues.py', ['change', q]); ok('./init-broker.sh', ['rental-service']); await purgeAll();
  assert.doesNotMatch(run('./check.sh', [], { CHECK_GAP: '0' }).out, /apps\.conf|missing|not finished|does not get/);
});

test('6  running every script again changes nothing: same container, same rights, same passwords, open connections stay', { timeout: 240000 }, async () => {
  const snapshot = () => JSON.stringify([execFileSync('docker', ['inspect', '-f', '{{.Id}} {{.State.StartedAt}}', C], { encoding: 'utf8' }),
    ...['list_users', 'list_permissions', 'list_topic_permissions', 'list_operator_policies', 'list_vhost_limits', 'list_exchanges'].map((x) => ctl(x).split('\n').sort()),
    ctl('list_user_limits', '--global'), ctl('list_queues', 'name', 'arguments', 'messages').split('\n').sort(), ctl('list_bindings').split('\n').sort(),
    readdirSync(`${DIR}secrets`).sort().map((f) => [f, readFileSync(`${DIR}secrets/${f}`, 'utf8')]), readFileSync(`${DIR}.env`, 'utf8')]);
  const first = snapshot(), sessions = () => ctl('list_connections', '--no-table-headers', 'pid', 'user').split('\n').sort(); const before = sessions(); assert.ok(before.length > APPS.length);
  ok('./up.sh'); for (const a of APPS) ok('./init-broker.sh', [a.name]);
  assert.deepEqual(JSON.parse(snapshot()), JSON.parse(first));
  assert.deepEqual(sessions(), before, 'nobody was disconnected');
  await works(conns['crisper-one'], 'the old connection still sends', async (ch) => { ch.publish(EVENTS, 'user.registered', envelope('user.registered')); });
});

test('6b rotation: one command; the old password and the open connections end, other apps do not notice, the queues stay', { timeout: 240000 }, async () => {
  const old = password('game-lobbies'), c = await connect('game-lobbies'); let closed = false; c.on('close', () => { closed = true; });
  ok('./init-broker.sh', ['--rotate', 'game-lobbies']);
  await until('the open connection is closed', () => closed);
  assert.notEqual(password('game-lobbies'), old);
  await assert.rejects(connect('game-lobbies', old), /ACCESS_REFUSED|403/);
  conns['game-lobbies'] = await connect('game-lobbies');
  await works(conns['game-lobbies'], 'its rights are the same', async (ch) => { ch.publish(EVENTS, 'rental.state_changed', envelope('x')); await ch.checkQueue('game-lobbies.events'); });
  await refused(conns['game-lobbies'], 'and not more', async (ch) => { ch.publish(EVENTS, 'token.earned', envelope('x')); });
  await works(conns['crisper-one'], 'others', async (ch) => { ch.publish(EVENTS, 'user.registered', envelope('x')); });
  const oldOperator = password('operator'); ok('rm', ['secrets/operator.amqp']); ok('./up.sh');
  assert.notEqual(password('operator'), oldOperator); await assert.rejects(connect('operator', oldOperator), /ACCESS_REFUSED|403/);
  assert.notEqual(run('./init-broker.sh', ['hacker']).code, 0); assert.notEqual(run('./init-broker.sh', ['operator']).code, 0); assert.notEqual(run('./init-broker.sh', []).code, 0);
});

test('6c a restart, a power cut and a new container lose no stored message, no user and no right', { timeout: 240000 }, async () => {
  const send = (n) => works(conns['crisper-one'], 'send', async (ch) => { for (let i = 0; i < n; i++) ch.publish(EVENTS, 'user.deleted', envelope('user.deleted'), { persistent: true }); });
  await works(conns['campus-drop'], 'purge', (ch) => ch.purgeQueue('campus-drop.events'));
  const compose = (...a) => execFileSync('docker', ['compose', '-p', 'crisper-shared', ...a], { cwd: DIR, stdio: 'ignore' });
  let n = 0;
  for (const [what, how] of [['restart', () => compose('restart')], ['power cut', () => { execFileSync('docker', ['kill', '-s', 'KILL', C]); }], ['new container', () => compose('up', '-d', '--force-recreate')]]) {
    await send(50); n += 50;
    how(); ok('./up.sh');
    await until(`${n} messages after: ${what}`, () => count('campus-drop.events') === n);
    conns['crisper-one'] = await connect('crisper-one'); conns['campus-drop'] = await connect('campus-drop');
    await refused(conns['campus-drop'], `after ${what}: rights`, async (ch) => { ch.publish(EVENTS, 'user.deleted', envelope('x')); });
  }
  assert.doesNotMatch(ctl('list_users'), /guest/);
});

test('7  no secret in any output, in the log, in the container\'s settings or readable by others', { timeout: 240000 }, () => {
  const log = execFileSync('sh', ['-c', `docker logs ${C} 2>&1; docker inspect ${C}`], { encoding: 'utf8', maxBuffer: 1e8 });
  for (const a of [...APPS.map((x) => x.name), 'operator']) password(a);
  assert.ok(secrets.size >= APPS.length + 2 && printed.length > 1000);
  for (const s of secrets) { assert.ok(s.length === 48); assert.ok(!printed.includes(s), 'a script printed a password'); assert.ok(!log.includes(s), 'a password is in the log or the settings'); }
  for (const f of readdirSync(`${DIR}secrets`)) assert.equal(statSync(`${DIR}secrets/${f}`).mode & 0o777, 0o600, f);
  assert.equal(statSync(`${DIR}secrets`).mode & 0o777, 0o700); assert.equal(statSync(`${DIR}.env`).mode & 0o777, 0o600);
  // H4: how the container really runs
  const i = JSON.parse(execFileSync('docker', ['inspect', C], { encoding: 'utf8' }))[0];
  assert.equal(i.HostConfig.ReadonlyRootfs, true); assert.deepEqual(i.HostConfig.CapDrop, ['ALL']); assert.equal(i.HostConfig.Privileged, false); assert.ok(i.HostConfig.Memory > 0 && i.HostConfig.PidsLimit > 0);
  assert.notEqual(execFileSync('docker', ['exec', C, 'id', '-u'], { encoding: 'utf8' }).trim(), '0');
  // on the network of the apps only 5672 answers (not Erlang's ports, not the metrics)
  const ip = Object.values(i.NetworkSettings.Networks)[0].IPAddress;
  const from = (port) => spawnSync('docker', ['run', '--rm', '--network', 'crisper-shared', '--entrypoint', 'nc', i.Config.Image, '-z', '-w', '3', ip, String(port)]).status;
  assert.equal(from(5672), 0); for (const p of [4369, 25672, 15672, 15692]) assert.notEqual(from(p), 0, `port ${p}`);
});

test('8  --remove takes the user away and leaves its queues', { timeout: 240000 }, async () => {
  ok('./init-broker.sh', ['--remove', 'campus-drop']);
  assert.ok(!existsSync(`${DIR}secrets/campus-drop.amqp`)); assert.ok(count('campus-drop.events') >= 0);
  ok('./init-broker.sh', ['--remove', 'campus-drop']);
});
