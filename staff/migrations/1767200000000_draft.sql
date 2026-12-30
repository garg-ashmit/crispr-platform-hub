-- Up Migration
-- What somebody typed when the token was over, encrypted like the rest, until the new token is there (seconds).
ALTER TABLE sessions ADD COLUMN draft bytea;

-- Down Migration
ALTER TABLE sessions DROP COLUMN draft;
