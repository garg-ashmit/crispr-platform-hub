"""For dlq.py and queues.py: a small AMQP client on plain Python 3, and the operator's login."""
import os, pathlib, socket, struct

HERE = pathlib.Path(__file__).resolve().parent


class Closed(Exception):
    pass


class Amqp:
    """The small part of AMQP 0-9-1 that the operator needs. After an error (Closed) the connection is of no more use: make a new one."""

    def __init__(self, host, port, user, password):
        self.s = socket.create_connection((host, port), timeout=15)
        self.f = self.s.makefile("rb")
        self.s.sendall(b"AMQP\x00\x00\x09\x01")
        self.wait(10, 10)
        login = f"\x00{user}\x00{password}".encode()
        self.send(0, 10, 11, struct.pack(">I", 0) + self.short("PLAIN") + struct.pack(">I", len(login)) + login + self.short("en_US"))
        a = self.wait(10, 30)
        self.send(0, 10, 31, a[:6] + struct.pack(">H", 0))
        self.send(0, 10, 40, self.short("/") + b"\x00\x00")
        self.wait(10, 41)
        self.send(1, 20, 10, b"\x00")
        self.wait(20, 11)
        self.send(1, 85, 10, b"\x00")
        self.wait(85, 11)

    @staticmethod
    def short(s):
        b = s.encode()
        return bytes([len(b)]) + b

    def frame(self, kind, ch, payload):
        self.s.sendall(struct.pack(">BHI", kind, ch, len(payload)) + payload + b"\xce")

    def send(self, ch, cls, method, args):
        self.frame(1, ch, struct.pack(">HH", cls, method) + args)

    def read(self):
        while True:
            head = self.f.read(7)
            if len(head) < 7:
                raise Closed("the broker closed the connection (wrong password?)")
            kind, _, size = struct.unpack(">BHI", head)
            payload = self.f.read(size + 1)[:-1]
            if kind != 8:
                return kind, payload

    def wait(self, *want):
        """The next method; want = (class, method) pairs, flat."""
        pairs = list(zip(want[::2], want[1::2]))
        kind, p = self.read()
        got = struct.unpack(">HH", p[:4]) if kind == 1 else (0, 0)
        if got in pairs:
            self.got = got
            return p[4:]
        if got in ((10, 50), (20, 40)):
            raise Closed(p[7:7 + p[6]].decode())
        raise Closed(f"unexpected answer {got}")

    def get(self, queue):
        self.send(1, 60, 70, b"\x00\x00" + self.short(queue) + b"\x00")
        a = self.wait(60, 71, 60, 72)
        if self.got == (60, 72):
            return None
        tag, self.left = struct.unpack(">Q", a[:8])[0], struct.unpack(">I", a[-4:])[0]
        _, head = self.read()
        size = struct.unpack(">Q", head[4:12])[0]
        body = b""
        while len(body) < size:
            body += self.read()[1]
        return tag, head[12:], body

    def publish(self, queue, props, body):
        """Default exchange, mandatory: a queue that does not exist sends the message back instead of losing it."""
        self.send(1, 60, 40, b"\x00\x00" + self.short("") + self.short(queue) + b"\x01")
        self.frame(2, 1, struct.pack(">HHQ", 60, 0, len(body)) + props)
        for i in range(0, len(body), 100000):
            self.frame(3, 1, body[i:i + 100000])
        self.wait(60, 80, 60, 50)
        if self.got != (60, 80):
            raise Closed(f"there is no queue {queue}: nothing was moved")

    def ack(self, tag):
        self.send(1, 60, 80, struct.pack(">QB", tag, 0))

    def close(self):
        self.send(0, 10, 50, struct.pack(">H", 200) + self.short("bye") + b"\x00" * 4)
        self.wait(10, 51)

    def _reply(self, cls, method, args, ok):
        self.send(1, cls, method, args)
        return self.wait(cls, ok)

    def exchange(self, name, kind):
        self._reply(40, 10, b"\x00\x00" + self.short(name) + self.short(kind) + b"\x02" + struct.pack(">I", 0), 11)

    def queue(self, name, args=None, passive=False):
        """Makes a durable queue (or only looks at it); gives back (messages, listeners). Another setting than the existing queue has: Closed with PRECONDITION_FAILED."""
        t = b"".join(self.short(k) + (b"S" + struct.pack(">I", len(v)) + v.encode() if isinstance(v, str) else b"l" + struct.pack(">q", v)) for k, v in (args or {}).items())
        a = self._reply(50, 10, b"\x00\x00" + self.short(name) + (b"\x03" if passive else b"\x02") + struct.pack(">I", len(t)) + t, 11)
        return struct.unpack(">II", a[-8:])

    def bind(self, queue, exchange, key):
        self._reply(50, 20, b"\x00\x00" + self.short(queue) + self.short(exchange) + self.short(key) + b"\x00" + struct.pack(">I", 0), 21)

    def unbind(self, queue, exchange, key):
        self._reply(50, 50, b"\x00\x00" + self.short(queue) + self.short(exchange) + self.short(key) + struct.pack(">I", 0), 51)

    def delete_empty(self, queue):
        """Only when nobody listens and nothing is in it; otherwise Closed with PRECONDITION_FAILED."""
        self._reply(50, 40, b"\x00\x00" + self.short(queue) + b"\x03", 41)


def without_headers(props):
    """The apps count their attempts in a header: without it a message that was moved back gets all its attempts again."""
    flags, i = struct.unpack(">H", props[:2])[0], 2
    for bit in (15, 14):
        if flags >> bit & 1:
            i += 1 + props[i]
    if not flags >> 13 & 1:
        return props
    n = struct.unpack(">I", props[i:i + 4])[0]
    return struct.pack(">H", flags & ~(1 << 13)) + props[2:i] + props[i + 4 + n:]


def address():
    """BIND_ADDR of .env, as in docker-compose.yml."""
    for line in (HERE / ".env").read_text().splitlines() if (HERE / ".env").exists() else []:
        if line.startswith("BIND_ADDR="):
            return line.split("=", 1)[1] or "127.0.0.1"
    return "127.0.0.1"


def operator():
    secret = HERE / "secrets" / "operator.amqp"
    if not secret.exists():
        raise Closed("no operator's password here: run ./up.sh first")
    return Amqp(address(), int(os.environ.get("BROKER_PORT", "5672")), "operator", secret.read_text().strip())
