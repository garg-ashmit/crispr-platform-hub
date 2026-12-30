# Crispr platform hub

Two small, separate programs for a platform of student-club web apps. They share this repository and nothing else.

| | What it does | Built with |
|---|---|---|
| **`broker/`** the message system | Apps tell each other what happened ("upload approved") without waiting for each other. Each app has its own user that can do only what one table allows. | RabbitMQ 4.4, Bash, Python (standard library only) |
| **`staff/`** the staff app | For moderators and admins: how much waits in every app, oldest first, with a button to the right place; accounts and help requests; for admins also people, tokens, club requests and the app buttons of the home page. | TypeScript, Fastify, PostgreSQL |

![The page "Waiting" on a laptop and a phone, with example numbers](docs/waiting.png)

They are separate on purpose. The message system runs all the time and changes almost never; a web page changes often and is easier to attack. A bug in the page must not reach the messages of all apps.

## Try it on a laptop

You need Docker with Compose, Node 22 and Python 3.

**The staff app**, with a stand-in login and invented numbers:

```sh
cd staff
npm ci
npm run demo          # then open http://localhost:18700
```

Choose "moderator" and you see the page; "student" or "moderator, without a second factor" get a 404. One of the apps never answers, on purpose: log in as admin to see how that looks.

**The message system:**

```sh
cd broker
./up.sh                              # starts RabbitMQ on 127.0.0.1:5672
./init-broker.sh crisper-one         # queues, rights and password of one app
./check.sh                           # "OK", or what is wrong
docker compose -p crisper-shared down -v      # away with it, data included
```

## How the message system works

- **One table, [`broker/apps.conf`](broker/apps.conf),** says who may send which event and which queues exist. The scripts, the check and the tests all read it.
- **Apps create nothing.** In RabbitMQ an app that may create its own exchanges or queues can hand messages on by a detour, and the check of the routing key does not see it. So the script makes every queue, retry queue and dead-letter queue, and apps get no `configure` right at all. The tests try the detours and expect them to fail.
- **Nothing is lost quietly.** A failed message waits and comes back; after too many attempts it lies in a dead-letter queue. `dlq.py` shows it and moves it back. `queues.py` rebuilds a queue with new settings while messages keep coming in.
- **`check.sh`** prints `OK` or names each fault: an alarm, a queue nobody listens to, a queue that only grows, rights that differ from the table.

An event is JSON: `id` (uuid), `type` (also the routing key, e.g. `upload.approved`), `version`, `occurred_at`, `producer`, `data`. A message can arrive twice, so listeners ignore an `id` they have already handled.

## How the staff app works

- **Sign-in** with the platform's OpenID Connect provider ("Crispr One", not part of this repository): authorization code with PKCE. Only the role `moderator` or `admin` with a proven second factor gets in; everybody else sees a 404.
- **No power of its own.** It asks every app with the token of the person who looks, and the app checks that token itself. There is no master key and no access to another database.
- **People, tokens, help requests and the app buttons belong to Crispr One.** The pages here only show them and pass on what the person decides, over Crispr One's staff API (`/v1/staff/...`). Nothing of it is stored here. Moderators do not see the admins' pages, and Crispr One refuses them too.
- **Big steps are checked first.** Giving tokens to many people shows how many and some names before anything happens; then it needs a reason and a fresh code from the authenticator app. The code is passed on, never stored or logged. A form that is sent twice is done once.
- **Short trust.** Access tokens live 10 minutes and no refresh token is kept, so a role that was taken away is gone after 10 minutes at the latest. Sessions are stored encrypted, end after 30 minutes without use, and after 8 hours in any case.
- **Honest numbers.** An app that is down, slow or answers something odd is shown as "not reachable", never as 0. The page opens within 3 seconds even if all of them hang.
- **No JavaScript** in the browser.

An app joins by answering `GET /v1/moderation/summary`:

```json
{"app": "content-portal", "items": [
  {"kind": "uploads", "label": "Papers waiting", "waiting": 12, "oldest_at": "2026-01-05T10:00:00Z", "path": "/moderate"}
]}
```

It must check the bearer token (audience `urn:crisper:api`, role, `acr` = `urn:crisper:mfa`), count only what this person may decide, and send numbers only: no names, no titles.

## Tests

```sh
broker/test/run.sh                      # against a real, throwaway RabbitMQ; about 15 minutes
broker/test/release-test.sh
cd staff && npm ci && npm run test:all  # against a real PostgreSQL, with stand-ins for the login and the apps
staff/deploy/test/from-nothing.sh       # the whole installation in containers
```

The scripts that install something refuse to run where an installation already exists. A push runs the short checks; the long ones are started by hand in GitHub Actions.

## What is not done

- It has not run for real users yet.
- A log of who did what and a system page are ideas, not code. Crispr One keeps its own log of every change.
- The pages with Crispr One's staff API were tested with a stand-in (`staff/dev/one-stub.mjs`), not yet with the real one.
- One broker, no cluster and no TLS: it is meant for one private network.
- The login provider and the other apps are separate projects. The tests here use stand-ins for them.
- Memory and speed under heavy load have not been measured.

How to install and run it: [`broker/RUNBOOK.txt`](broker/RUNBOOK.txt), [`staff/RUNBOOK.txt`](staff/RUNBOOK.txt). How to report a security problem: [`SECURITY.md`](SECURITY.md).

## Who made it

A project by [garg-ashmit](https://github.com/garg-ashmit) for the student club CRISPR. The club's web apps needed a way to tell each other what happened without depending on each other, and without one hacked app being able to speak for another; that is the message system. The staff app saves moderators from opening every app to see whether something waits there.

## Licence

[MIT](LICENSE), with two exceptions: the logo belongs to the student club CRISPR and is not under MIT, and the font Montserrat keeps its own licence, the SIL Open Font License. See [NOTICE](NOTICE).
