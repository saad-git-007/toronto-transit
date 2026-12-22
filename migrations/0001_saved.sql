CREATE TABLE saved (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  data TEXT NOT NULL,
  created INTEGER NOT NULL,
  updated INTEGER NOT NULL
);
CREATE TABLE login_failures (who TEXT NOT NULL, at INTEGER NOT NULL);
CREATE INDEX login_failures_at ON login_failures (at);
