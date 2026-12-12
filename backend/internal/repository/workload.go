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
	report := models.CashierWorkload{Date: date, Timezone: cashierTimezone}
	facts, err := cashierHours(ctx, s.db, businessID, []string{date}, "")
	if err != nil {
		return report, err
	}
	for _, fact := range facts[date] {
		hour := models.CashierWorkloadHour{
			Hour: fact.hour, ReceiptCount: fact.receipts,
			CashierCount: fact.cashiers, CashierHours: fact.hours,
		}
		if fact.cashiers > 0 {
			perCashier := float64(fact.receipts) / float64(fact.cashiers)
			perCashierHour := float64(fact.receipts) / fact.hours
			hour.ReceiptsPerCashier = &perCashier
			hour.ReceiptsPerCashierHour = &perCashierHour
		}
		report.Hourly = append(report.Hourly, hour)
	}
	return report, nil
}
