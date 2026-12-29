-- Up Migration
-- Everything this app stores: at most 8 hours per row. A sign-in that has only begun is in the browser's cookie, encrypted: nobody can fill a table by beginning sign-ins.
CREATE TABLE sessions (
  id_hash           text PRIMARY KEY,               -- hash of the cookie, never the cookie
  sub               text NOT NULL,
  csrf              text NOT NULL,
  sealed            bytea NOT NULL,                 -- name, roles and tokens, encrypted with SESSION_SECRET
  access_expires_at timestamptz NOT NULL,
  last_seen_at      timestamptz NOT NULL DEFAULT now(),
  expires_at        timestamptz NOT NULL
);
CREATE INDEX sessions_expires ON sessions (expires_at);
GRANT SELECT, INSERT, UPDATE, DELETE ON sessions TO staff_app;

-- Down Migration
DROP TABLE sessions;
