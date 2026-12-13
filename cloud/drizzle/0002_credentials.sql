CREATE TABLE crona_credentials (
  login TEXT PRIMARY KEY NOT NULL CHECK(length(login) BETWEEN 3 AND 40),
  account_id TEXT NOT NULL UNIQUE REFERENCES crona_accounts(id) ON DELETE CASCADE,
  salt TEXT NOT NULL,
  verifier TEXT NOT NULL,
  iterations INTEGER NOT NULL CHECK(iterations BETWEEN 600000 AND 2000000)
);
--> statement-breakpoint
CREATE TABLE crona_sessions (
  digest TEXT PRIMARY KEY NOT NULL,
  account_id TEXT NOT NULL REFERENCES crona_accounts(id) ON DELETE CASCADE,
  expires INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX crona_sessions_by_expiry ON crona_sessions(expires);
--> statement-breakpoint
CREATE TABLE crona_limits (
  scope TEXT PRIMARY KEY NOT NULL,
  attempts INTEGER NOT NULL,
  expires INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX crona_limits_expiry ON crona_limits(expires);
