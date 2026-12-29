#!/usr/bin/env python3
"""Makes the queues of apps.conf. For the operator, on the machine of the broker. Needs only Python 3.

  ./queues.py apply <app>        make what is missing (init-broker.sh does this), take away bindings that are no longer in apps.conf. Never touches a message
  ./queues.py change <queue>     after a line in apps.conf got other settings (e.g. the retry time): make the queue again with them, without losing a message.
                                 STOP THE APP FIRST. If this stops half way: run it again, it goes on
  ./queues.py names <app>        only print what belongs to the app (exchange, queue and binding lines, for check.sh)
"""
import subprocess, sys

sys.dont_write_bytecode = True
from amqp_small import HERE, Closed, operator, without_headers  # noqa: E402

EVENTS, DLX = "crisper.events", "crisper.dlx"


def lines(app=None):
    """The "hear" lines: (app, queue, retry ms or None, events)."""
    out = []
    for line in (HERE / "apps.conf").read_text().splitlines():
        w = line.split()
        if w and w[0] == "hear" and app in (None, w[1]):
            out.append((w[1], w[2], None if w[3] == "-" else int(w[3]), w[5:]))
    return out


def plan(queue, retry, events):
    """What one line means: exchanges, queues with their settings, bindings (queue, exchange, key)."""
    x = queue.split(".")[0] + ".retry"
    exchanges = [x] if retry else []
    queues = {f"{queue}.dlq": {}, queue: {"x-dead-letter-exchange": DLX, "x-dead-letter-routing-key": f"{queue}.dead"}}
    bindings = [(f"{queue}.dlq", DLX, f"{queue}.dead")]
    if retry:
        queues[f"{queue}.retry"] = {"x-message-ttl": retry, "x-dead-letter-exchange": x, "x-dead-letter-routing-key": queue}
        bindings += [(f"{queue}.retry", x, f"{queue}.retry"), (queue, x, queue)]
    return exchanges, queues, bindings + [(queue, EVENTS, e) for e in events]       # events last: from then on messages come in, and all else is ready


def existing_bindings():
    r = subprocess.run(["docker", "exec", "crisper-shared-rabbitmq-1", "rabbitmqctl", "-q", "list_bindings", "--no-table-headers", "source_name", "destination_name", "routing_key"],
                       capture_output=True, text=True, stdin=subprocess.DEVNULL)
    if r.returncode:
        raise Closed("rabbitmqctl list_bindings failed")
    rows = [line.split("\t") for line in r.stdout.splitlines()]
    return [(d, s, k) for s, d, k in (row for row in rows if len(row) == 3) if s]


def apply_line(queue, retry, events):
    exchanges, queues, bindings = plan(queue, retry, events)
    m = operator()
    for x in exchanges:
        m.exchange(x, "direct")
    for q, args in queues.items():
        try:
            m.queue(q, args)
        except Closed as e:
            if "PRECONDITION" in str(e):
                raise Closed(f"{q} exists with other settings than apps.conf says. Stop the app, then: ./queues.py change {queue}")
            raise
    for b in bindings:
        m.bind(*b)
    for q, x, key in existing_bindings():
        if q in queues and (q, x, key) not in bindings:
            m.unbind(q, x, key)
            print(f"{q} no longer gets {key} from {x}")
    m.close()


def look(queue):
    """(messages, listeners), or None when there is no such queue."""
    m = operator()
    try:
        r = m.queue(queue, passive=True)
    except Closed as e:
        if "NOT_FOUND" in str(e):
            return None
        raise
    m.close()
    return r


def move(source, target):
    """Every message is confirmed in its new queue before it leaves the old one: after a stop it may exist twice, never zero times."""
    m, n = operator(), 0
    while (got := m.get(source)) is not None:
        tag, props, body = got
        m.publish(target, without_headers(props), body)
        m.ack(tag)
        n += 1
    m.close()
    return n


def change(queue):
    found = [x for x in lines() if x[1] == queue]
    if not found:
        raise Closed(f"apps.conf has no queue {queue}")
    app, _, retry, events = found[0]
    hold, old = f"{queue}.hold", [q for q in (f"{queue}.retry", queue) if look(q)]
    for q in old:
        if look(q)[1]:
            raise Closed(f"{app} still listens to {q}: stop it first. Nothing changed")
    m = operator()
    m.queue(hold)
    for e in events:
        m.bind(hold, EVENTS, e)                                   # from here on new events are safe in the waiting room
    for q, x, key in existing_bindings():
        if q in old:
            m.unbind(q, x, key)                                   # nothing new comes into the old queues
    m.close()
    n = sum(move(q, hold) for q in old)
    m = operator()
    for q in old:
        m.delete_empty(q)
    m.close()
    apply_line(queue, retry, events)
    m = operator()
    for e in events:
        m.unbind(hold, EVENTS, e)
    m.close()
    n = move(hold, queue)
    m = operator()
    m.delete_empty(hold)
    m.close()
    print(f"OK: {queue} is new, {n} message(s) kept. Start {app} again")


def main(argv):
    if len(argv) != 2 or argv[0] not in ("apply", "change", "names"):
        print(__doc__)
        return 2
    if argv[0] == "change":
        change(argv[1])
        return 0
    for _, queue, retry, events in lines(argv[1]):
        if argv[0] == "apply":
            apply_line(queue, retry, events)
        else:
            exchanges, queues, bindings = plan(queue, retry, events)
            print("\n".join([f"exchange\t{x}" for x in exchanges] + [f"queue\t{q}" for q in queues] + [f"binding\t{x}\t{q}\t{k}" for q, x, k in bindings]))
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main(sys.argv[1:]))
    except (Closed, OSError) as e:
        sys.exit(f"queues.py: {e}")
