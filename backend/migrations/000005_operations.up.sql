-- Delta counts at entrances. A counter supplies its own stable event IDs.
CREATE TABLE visitor_counts (
    business_id uuid NOT NULL REFERENCES businesses ON DELETE CASCADE,
    source_id text NOT NULL,
    external_id text NOT NULL,
    observed_at timestamptz NOT NULL,
    visitors integer NOT NULL CHECK (visitors >= 0),
    PRIMARY KEY (business_id, source_id, external_id)
);
CREATE INDEX visitors_by_time ON visitor_counts (business_id, observed_at);

-- A service event can arrive before the POS exports its receipt.
CREATE TABLE service_events (
    business_id uuid NOT NULL REFERENCES businesses ON DELETE CASCADE,
    receipt_id text NOT NULL,
    queued_at timestamptz,
    started_at timestamptz NOT NULL,
    finished_at timestamptz NOT NULL,
    CHECK (queued_at <= started_at),
    CHECK (finished_at > started_at),
    PRIMARY KEY (business_id, receipt_id)
);
CREATE INDEX service_by_time ON service_events (business_id, started_at);

CREATE TABLE recipes (
    business_id uuid NOT NULL REFERENCES businesses ON DELETE CASCADE,
    product_id text NOT NULL,
    effective_on date NOT NULL,
    ingredients jsonb NOT NULL CHECK (jsonb_array_length(ingredients) > 0),
    PRIMARY KEY (business_id, product_id, effective_on)
);

CREATE TABLE opening_stock (
    business_id uuid NOT NULL REFERENCES businesses ON DELETE CASCADE,
    ingredient_id text NOT NULL,
    stock_date date NOT NULL,
    name text NOT NULL,
    unit text NOT NULL CHECK (unit IN ('g','ml','pcs')),
    on_hand integer NOT NULL CHECK (on_hand >= 0),
    reserve integer NOT NULL CHECK (reserve >= 0),
    pack_size integer NOT NULL CHECK (pack_size > 0),
    pack_price_kopecks integer CHECK (pack_price_kopecks >= 0),
    PRIMARY KEY (business_id, stock_date, ingredient_id)
);

CREATE TABLE metric_points (
    business_id uuid NOT NULL REFERENCES businesses ON DELETE CASCADE,
    source_id text NOT NULL,
    metric text NOT NULL,
    observed_at timestamptz NOT NULL,
    unit text NOT NULL,
    value double precision NOT NULL,
    PRIMARY KEY (business_id, source_id, metric, observed_at)
);
CREATE INDEX metrics_by_time ON metric_points (business_id, observed_at);
