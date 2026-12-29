#!/usr/bin/env python3
"""Read a dead-letter queue and move messages back. For the operator, on the machine of the broker. Needs only Python 3 (no packages).

  ./dlq.py show <queue>.dlq [--full]     every message: number, time, type, id, why it died. --full also prints the content (it can hold user ids: do not paste it into a chat)
  ./dlq.py back <queue>.dlq <id>|--all   put it back into <queue>. Only after the cause is fixed and you have looked at it
  ./dlq.py drop <queue>.dlq <id>|--all   delete it for good

A message is removed from the dead-letter queue only after the broker has confirmed the new copy: if this program dies in between, the message exists twice, never zero times
(apps ignore an id they have already handled).
"""
import json, re, struct, sys

sys.dont_write_bytecode = True
from amqp_small import Closed, operator, without_headers  # noqa: E402


def table(b):
    """An AMQP table as a dict (only what RabbitMQ puts into headers)."""
    out, i = {}, 0

    def value(i):
        t = chr(b[i]); i += 1
        if t in "Sx":
            n = struct.unpack(">I", b[i:i + 4])[0]
            return b[i + 4:i + 4 + n].decode("utf8", "replace"), i + 4 + n
        if t in "FA":
            n = struct.unpack(">I", b[i:i + 4])[0]
            part = b[i + 4:i + 4 + n]
            if t == "F":
                return table(part), i + 4 + n
            items, end, i = [], i + 4 + n, i + 4
            while i < end:
                v, i = value(i)
                items.append(v)
            return items, i
        if t == "V":
            return None, i
        if t == "D":
            return None, i + 5
        size = {"t": ("?", 1), "b": ("b", 1), "B": ("B", 1), "s": ("h", 2), "u": ("H", 2), "I": ("i", 4), "i": ("I", 4), "l": ("q", 8), "T": ("Q", 8), "f": ("f", 4), "d": ("d", 8)}[t]
        return struct.unpack(">" + size[0], b[i:i + size[1]])[0], i + size[1]

    while i < len(b):
        n = b[i]
        key = b[i + 1:i + 1 + n].decode("utf8", "replace")
        out[key], i = value(i + 1 + n)
    return out


def headers(props):
    flags, i = struct.unpack(">H", props[:2])[0], 2
    for bit in (15, 14):                                     # content type, content encoding
        if flags >> bit & 1:
            i += 1 + props[i]
    if not flags >> 13 & 1:
        return {}
    n = struct.unpack(">I", props[i:i + 4])[0]
    return table(props[i + 4:i + 4 + n])


def describe(props, body):
    try:
        e = json.loads(body)
        e = e if isinstance(e, dict) else {}
    except ValueError:
        e = {}
    death = (headers(props).get("x-death") or [{}])[0]
    clean = lambda v: re.sub(r"[^\x20-\x7e]", "?", str(v))[:60]          # text from another program: nothing in it may steer the terminal
    return clean(e.get("id", "no-id")), f'{clean(e.get("occurred_at", "?"))}  {clean(e.get("type", "not an event"))}  id {clean(e.get("id", "none"))}  from {clean(e.get("producer", "?"))}  why: {clean(death.get("reason", "?"))}  {len(body)} bytes'


def main(argv):
    full = "--full" in argv
    a = [x for x in argv if x != "--full"]
    if len(a) < 2 or a[0] not in ("show", "back", "drop") or not a[1].endswith(".dlq") or (a[0] != "show" and len(a) != 3):
        print(__doc__); return 2
    action, dlq, which = a[0], a[1], a[2] if len(a) > 2 else None
    m = operator()
    seen = done = 0
    limit = None
    # Everything taken and not acknowledged goes back to the queue, in the old order, when the connection closes.
    # Never more than were there at the start: a message moved back can fail and return at once, and would be moved for ever.
    while (limit is None or seen < limit) and (got := m.get(dlq)) is not None:
        tag, props, body = got
        limit = limit or m.left + 1
        seen += 1
        ident, text = describe(props, body)
        if action == "show":
            print(f"{seen}  {text}")
            if full:
                print("   " + ascii(body.decode("utf8", "replace"))[1:-1])
        elif which in ("--all", ident):
            if action == "back":
                m.publish(dlq[:-4], without_headers(props), body)
            m.ack(tag)
            done += 1
    m.close()
    if action == "show":
        print(f"{seen} message(s) in {dlq}")
    else:
        print(f"{done} of {seen} message(s) {'moved back to ' + dlq[:-4] if action == 'back' else 'deleted'}")
        return 0 if done else 1
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main(sys.argv[1:]))
    except (Closed, OSError) as e:
        sys.exit(f"dlq.py: {e}")
