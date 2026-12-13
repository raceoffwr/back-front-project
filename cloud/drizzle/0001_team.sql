CREATE TABLE crona_team (
  id TEXT PRIMARY KEY NOT NULL,
  business_id TEXT NOT NULL REFERENCES crona_businesses(id) ON DELETE CASCADE,
  account_id TEXT REFERENCES crona_accounts(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK(length(name) BETWEEN 1 AND 100),
  email TEXT NOT NULL CHECK(length(email) BETWEEN 3 AND 254),
  role TEXT NOT NULL CHECK(role IN ('editor','viewer')),
  invited_at TEXT NOT NULL,
  accepted_at TEXT,
  revision INTEGER NOT NULL DEFAULT 1,
  CHECK((account_id IS NULL) = (accepted_at IS NULL)),
  UNIQUE(business_id,account_id),
  UNIQUE(business_id,email)
);
--> statement-breakpoint
CREATE INDEX crona_team_by_account ON crona_team(account_id,business_id);
--> statement-breakpoint
CREATE INDEX crona_team_inbox ON crona_team(email,account_id);
--> statement-breakpoint
CREATE TABLE crona_backup_challenge (
  slot INTEGER PRIMARY KEY CHECK(slot=1),
  nonce TEXT NOT NULL,
  expires INTEGER NOT NULL,
  locked_until INTEGER NOT NULL DEFAULT 0
);
