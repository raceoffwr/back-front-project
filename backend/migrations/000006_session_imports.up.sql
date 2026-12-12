CREATE TABLE web_sessions (
    token_hash bytea PRIMARY KEY CHECK (octet_length(token_hash) = 32),
    api_key_hash bytea NOT NULL CHECK (octet_length(api_key_hash) = 32),
    scope text NOT NULL,
    expires_at timestamptz NOT NULL
);
CREATE INDEX web_sessions_expiry ON web_sessions (expires_at);

CREATE TABLE import_history (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    business_id uuid NOT NULL REFERENCES businesses ON DELETE CASCADE,
    imported_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    kind text NOT NULL,
    received integer NOT NULL CHECK (received BETWEEN 1 AND 5000),
    inserted integer NOT NULL CHECK (inserted BETWEEN 0 AND received)
);
CREATE INDEX import_history_recent ON import_history (business_id, imported_at DESC, id DESC);
