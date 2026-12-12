package repository

import (
	"context"

	"github.com/jackc/pgx/v5"
)

type queryer interface {
	Query(context.Context, string, ...any) (pgx.Rows, error)
}

const cashierTimezone = "Europe/Moscow"

type cashierHour struct {
	hour      int
	receipts  int64
	revenue   int64
	cashiers  int64
	hours     float64
	minOnDuty int
	coverage  []coveragePeriod
}

type coveragePeriod struct {
	StartMicros int64 `json:"start_us"`
	EndMicros   int64 `json:"end_us"`
	OnDuty      int   `json:"on_duty"`
}

// Read the requested local dates in one snapshot, keeping sales independent of shift joins.
func cashierHours(ctx context.Context, db queryer, businessID string, dates []string, coverageDate string) (map[string][]cashierHour, error) {
	rows, err := db.Query(ctx, `
		WITH days AS (
			SELECT date, date::date::timestamp AT TIME ZONE $3 AS lo,
			       (date::date + 1)::timestamp AT TIME ZONE $3 AS hi
			FROM unnest($2::text[]) AS d(date)
		), sales AS (
			SELECT d.date, EXTRACT(HOUR FROM sold_at AT TIME ZONE $3)::int AS hour, COUNT(*) AS receipts, SUM(amount_kopecks) AS revenue
			FROM days d JOIN receipts ON business_id = $1 AND sold_at >= d.lo AND sold_at < d.hi
			GROUP BY 1, 2
		), slots AS (
			SELECT d.date, EXTRACT(HOUR FROM t AT TIME ZONE $3)::int AS hour,
			       t AS lo, LEAST(t + interval '1 hour', d.hi) AS hi
			FROM days d CROSS JOIN LATERAL
			     generate_series(d.lo, d.hi - interval '1 microsecond', interval '1 hour') AS g(t)
		), cashier_intervals AS (
			SELECT h.lo, s.cashier_id,
			       range_agg(tstzrange(GREATEST(h.lo, s.starts_at), LEAST(h.hi, s.ends_at), '[)')) AS worked
			FROM slots h JOIN cashier_shifts s ON s.business_id = $1
			  AND s.starts_at < h.hi AND s.ends_at > h.lo
			GROUP BY h.lo, s.cashier_id
		), spans AS (
			SELECT lo, cashier_id, span FROM cashier_intervals CROSS JOIN LATERAL unnest(worked) AS u(span)
		), staff AS (
			SELECT h.date, h.hour, COUNT(DISTINCT cashier_id) AS cashiers,
			       SUM(EXTRACT(EPOCH FROM upper(span) - lower(span))) / 3600 AS cashier_hours
			FROM slots h JOIN spans USING (lo) GROUP BY h.date, h.hour
		), changes AS (
			SELECT lo, lo AS t, 0 AS delta FROM slots
			UNION ALL SELECT lo, lower(span), 1 FROM spans
			UNION ALL SELECT lo, upper(span), -1 FROM spans
		), on_duty AS (
			-- Combine simultaneous arrivals and departures before measuring coverage.
			SELECT lo, t, SUM(SUM(delta)) OVER times AS n, LEAD(t) OVER times AS next_t
			FROM changes GROUP BY lo, t
			WINDOW times AS (PARTITION BY lo ORDER BY t)
		), coverage AS (
			SELECT h.date, h.hour, MIN(n)::int AS minimum,
			       jsonb_agg(jsonb_build_object(
			           'start_us', (EXTRACT(EPOCH FROM c.t) * 1000000)::bigint,
			           'end_us', (EXTRACT(EPOCH FROM COALESCE(c.next_t, h.hi)) * 1000000)::bigint,
			           'on_duty', c.n::int
			       ) ORDER BY c.t) FILTER (WHERE h.date = $4) AS periods
			FROM slots h JOIN on_duty c ON c.lo = h.lo AND c.t < h.hi GROUP BY h.date, h.hour
		)
		SELECT d.date, h.hour, COALESCE(sales.receipts, 0), COALESCE(sales.revenue, 0), COALESCE(staff.cashiers, 0),
		       COALESCE(staff.cashier_hours, 0)::float8, COALESCE(coverage.minimum, 0), coverage.periods
		FROM businesses CROSS JOIN days d CROSS JOIN generate_series(0, 23) AS h(hour)
		LEFT JOIN sales USING (date, hour) LEFT JOIN staff USING (date, hour)
		LEFT JOIN coverage USING (date, hour)
		WHERE businesses.id = $1 ORDER BY d.date, h.hour`, businessID, dates, cashierTimezone, coverageDate)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	result := make(map[string][]cashierHour, len(dates))
	for rows.Next() {
		var date string
		var h cashierHour
		if err := rows.Scan(&date, &h.hour, &h.receipts, &h.revenue, &h.cashiers, &h.hours, &h.minOnDuty, &h.coverage); err != nil {
			return nil, err
		}
		result[date] = append(result[date], h)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	if len(result) == 0 {
		return nil, ErrBusinessNotFound
	}
	return result, nil
}
