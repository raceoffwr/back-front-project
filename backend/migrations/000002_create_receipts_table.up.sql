CREATE TABLE receipts (
    business_id UUID NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
    external_id TEXT NOT NULL CHECK (octet_length(external_id) BETWEEN 1 AND 128),
    sold_at TIMESTAMPTZ NOT NULL,
    amount_kopecks INTEGER NOT NULL CHECK (amount_kopecks > 0),
    PRIMARY KEY (business_id, external_id)
);

CREATE INDEX receipts_business_sold_at_idx ON receipts (business_id, sold_at);
