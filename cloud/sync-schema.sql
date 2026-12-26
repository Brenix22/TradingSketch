CREATE TABLE IF NOT EXISTS sync_workspaces (
  account TEXT PRIMARY KEY,
  revision INTEGER NOT NULL,
  records TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sync_sessions (
  token_hash TEXT PRIMARY KEY,
  account TEXT NOT NULL,
  email TEXT NOT NULL,
  expires INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS sync_login (
  state TEXT PRIMARY KEY,
  verifier TEXT NOT NULL,
  desktop INTEGER NOT NULL,
  expires INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS sync_codes (
  code_hash TEXT PRIMARY KEY,
  account TEXT NOT NULL,
  email TEXT NOT NULL,
  expires INTEGER NOT NULL
);
