CREATE TABLE cashier_shifts (
    business_id UUID NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
    cashier_id TEXT NOT NULL CHECK (octet_length(cashier_id) BETWEEN 1 AND 128),
    starts_at TIMESTAMPTZ NOT NULL,
    ends_at TIMESTAMPTZ NOT NULL CHECK (ends_at > starts_at),
    PRIMARY KEY (business_id, cashier_id, starts_at)
);

CREATE INDEX cashier_shifts_business_end_idx ON cashier_shifts (business_id, ends_at);
