CREATE TABLE IF NOT EXISTS devices (
  owner TEXT NOT NULL, device TEXT NOT NULL, subscription TEXT NOT NULL,
  rules TEXT NOT NULL, events TEXT NOT NULL, touched INTEGER NOT NULL,
  version INTEGER NOT NULL DEFAULT 1, PRIMARY KEY(owner,device)
);
