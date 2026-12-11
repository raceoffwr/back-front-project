package repository

import (
	"context"
	"errors"

	"github.com/jackc/pgx/v5/pgconn"
	"github.com/raceoffwr/back-front-project/backend/internal/models"
)

var ErrShiftConflict = errors.New("смена с таким кассиром и временем начала уже имеет другое время окончания")

func (s *SalesRepository) RecordCashierShift(ctx context.Context, businessID string, shift models.CashierShift) (bool, error) {
	result, err := s.db.Exec(ctx, `
		INSERT INTO cashier_shifts (business_id, cashier_id, starts_at, ends_at)
		VALUES ($1, $2, $3, $4)
		ON CONFLICT (business_id, cashier_id, starts_at) DO NOTHING`,
		businessID, shift.CashierID, shift.StartsAt, shift.EndsAt)
	if err != nil {
		var pgErr *pgconn.PgError
		if errors.As(err, &pgErr) && pgErr.Code == "23503" {
			return false, ErrBusinessNotFound
		}
		return false, err
	}
	if result.RowsAffected() == 1 {
		return true, nil
	}

	var identical bool
	err = s.db.QueryRow(ctx, `
		SELECT ends_at = $4 FROM cashier_shifts
		WHERE business_id = $1 AND cashier_id = $2 AND starts_at = $3`,
		businessID, shift.CashierID, shift.StartsAt, shift.EndsAt).Scan(&identical)
	if err == nil && !identical {
		return false, ErrShiftConflict
	}
	return false, err
}

func (s *SalesRepository) CashierWorkload(ctx context.Context, businessID, date string) (models.CashierWorkload, error) {
	report := models.CashierWorkload{Date: date, Timezone: "Europe/Moscow"}
	rows, err := s.db.Query(ctx, `
		WITH day AS (
			SELECT ($2::date::timestamp AT TIME ZONE $3) AS lo,
			       (($2::date + 1)::timestamp AT TIME ZONE $3) AS hi
		), sales AS (
			SELECT EXTRACT(HOUR FROM sold_at AT TIME ZONE $3)::int AS hour, COUNT(*) AS receipts
			FROM receipts, day
			WHERE business_id = $1 AND sold_at >= day.lo AND sold_at < day.hi
			GROUP BY 1
		), slots AS (
			SELECT EXTRACT(HOUR FROM start_at AT TIME ZONE $3)::int AS hour,
			       start_at, LEAST(start_at + interval '1 hour', day.hi) AS end_at
			FROM day CROSS JOIN LATERAL
			     generate_series(day.lo, day.hi - interval '1 microsecond', interval '1 hour') AS slot(start_at)
		), cashier_intervals AS (
			SELECT h.hour, s.cashier_id,
			       range_agg(tstzrange(GREATEST(h.start_at, s.starts_at), LEAST(h.end_at, s.ends_at), '[)')) AS worked
			FROM slots h JOIN cashier_shifts s ON s.business_id = $1
			  AND s.starts_at < h.end_at AND s.ends_at > h.start_at
			GROUP BY h.hour, s.cashier_id
		), staff AS (
			SELECT hour, COUNT(DISTINCT cashier_id) AS cashiers,
			       SUM(EXTRACT(EPOCH FROM upper(span) - lower(span))) / 3600 AS cashier_hours
			FROM cashier_intervals CROSS JOIN LATERAL unnest(worked) AS intervals(span)
			GROUP BY hour
		)
		SELECT h.hour, COALESCE(sales.receipts, 0), COALESCE(staff.cashiers, 0),
		       COALESCE(staff.cashier_hours, 0)::float8
		FROM businesses CROSS JOIN generate_series(0, 23) AS h(hour)
		LEFT JOIN sales USING (hour) LEFT JOIN staff USING (hour)
		WHERE businesses.id = $1 ORDER BY h.hour`, businessID, date, report.Timezone)
	if err != nil {
		return report, err
	}
	defer rows.Close()
	for rows.Next() {
		var hour models.CashierWorkloadHour
		if err := rows.Scan(&hour.Hour, &hour.ReceiptCount, &hour.CashierCount, &hour.CashierHours); err != nil {
			return report, err
		}
		if hour.CashierCount > 0 {
			perCashier := float64(hour.ReceiptCount) / float64(hour.CashierCount)
			perCashierHour := float64(hour.ReceiptCount) / hour.CashierHours
			hour.ReceiptsPerCashier = &perCashier
			hour.ReceiptsPerCashierHour = &perCashierHour
		}
		report.Hourly = append(report.Hourly, hour)
	}
	if err := rows.Err(); err != nil {
		return report, err
	}
	if len(report.Hourly) == 0 {
		return report, ErrBusinessNotFound
	}
	return report, nil
}
