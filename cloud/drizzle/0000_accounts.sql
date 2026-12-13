CREATE TABLE crona_accounts (
  id TEXT PRIMARY KEY NOT NULL,
  subject TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL
);
--> statement-breakpoint
CREATE TABLE crona_businesses (
  id TEXT PRIMARY KEY NOT NULL,
  account_id TEXT NOT NULL REFERENCES crona_accounts(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE(account_id, name)
);
--> statement-breakpoint
CREATE TABLE crona_imports (
  id TEXT PRIMARY KEY NOT NULL,
  business_id TEXT NOT NULL REFERENCES crona_businesses(id) ON DELETE CASCADE,
  position INTEGER NOT NULL CHECK(position > 0),
  kind TEXT NOT NULL,
  format TEXT NOT NULL CHECK(format IN ('application/json','text/csv')),
  bytes INTEGER NOT NULL CHECK(bytes BETWEEN 1 AND 8388608),
  received INTEGER NOT NULL CHECK(received BETWEEN 1 AND 5000),
  inserted INTEGER NOT NULL CHECK(inserted BETWEEN 1 AND received),
  imported_at TEXT NOT NULL,
  UNIQUE(business_id, position)
);
--> statement-breakpoint
CREATE TABLE crona_parts (
  import_id TEXT NOT NULL REFERENCES crona_imports(id) ON DELETE CASCADE,
  part INTEGER NOT NULL,
  content TEXT NOT NULL,
  PRIMARY KEY(import_id, part)
);
