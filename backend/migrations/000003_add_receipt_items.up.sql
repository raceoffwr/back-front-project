ALTER TABLE receipts
    ADD COLUMN items jsonb NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(items) = 'array');
