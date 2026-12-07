CREATE TABLE IF NOT EXISTS trip_invites (
  trip TEXT PRIMARY KEY,
  folder TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE
);
