package repository

import (
	"context"
	"errors"

	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/raceoffwr/back-front-project/backend/internal/models"
)

var (
	ErrBusinessNotFound = errors.New("компания не найдена")
	ErrReceiptConflict  = errors.New("чек с таким external_id уже содержит другие данные")
)

type SalesRepository struct {
	db *pgxpool.Pool
}

func NewSalesRepository(db *pgxpool.Pool) *SalesRepository {
	return &SalesRepository{db: db}
}

// RecordReceipt returns true only for the request that inserted the receipt.
func (s *SalesRepository) RecordReceipt(ctx context.Context, businessID string, receipt models.Receipt) (bool, error) {
	items := receipt.Items
	if items == nil {
		items = []models.ReceiptItem{}
	}
	result, err := s.db.Exec(ctx, `
		INSERT INTO receipts (business_id, external_id, sold_at, amount_kopecks, items)
		VALUES ($1, $2, $3, $4, $5)
		ON CONFLICT (business_id, external_id) DO NOTHING`,
		businessID, receipt.ExternalID, receipt.SoldAt, receipt.AmountKopecks, items)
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

	// A separate statement sees the committed winner of a concurrent insert.
	var identical bool
	err = s.db.QueryRow(ctx, `
		SELECT sold_at = $3 AND amount_kopecks = $4 AND items = $5::jsonb
		FROM receipts WHERE business_id = $1 AND external_id = $2`,
		businessID, receipt.ExternalID, receipt.SoldAt, receipt.AmountKopecks, items).Scan(&identical)
	if err != nil {
		return false, err
	}
	if !identical {
		return false, ErrReceiptConflict
	}
	return false, nil
}

func (s *SalesRepository) DailySales(ctx context.Context, businessID, date string) (models.DailySales, error) {
	report := models.DailySales{Date: date, Timezone: "Europe/Moscow", Hourly: make([]models.HourlySales, 24)}
	for hour := range report.Hourly {
		report.Hourly[hour].Hour = hour
	}
	rows, err := s.db.Query(ctx, `
		SELECT EXTRACT(HOUR FROM r.sold_at AT TIME ZONE $3)::int AS hour,
		       COUNT(r.sold_at), COALESCE(SUM(r.amount_kopecks), 0)
		FROM businesses b
		LEFT JOIN receipts r ON r.business_id = b.id
		  AND r.sold_at >= ($2::date::timestamp AT TIME ZONE $3)
		  AND r.sold_at < (($2::date + 1)::timestamp AT TIME ZONE $3)
		WHERE b.id = $1
		GROUP BY hour ORDER BY hour`, businessID, date, report.Timezone)
	if err != nil {
		return report, err
	}
	defer rows.Close()

	found := false
	for rows.Next() {
		found = true
		var hour *int
		var count, revenue int64
		if err := rows.Scan(&hour, &count, &revenue); err != nil {
			return report, err
		}
		if hour == nil {
			continue // The business exists but has no receipts on this date.
		}
		report.Hourly[*hour].ReceiptCount = count
		report.Hourly[*hour].RevenueKopecks = revenue
		report.ReceiptCount += count
		report.RevenueKopecks += revenue
		if count > report.PeakHourReceipts {
			report.PeakHour = hour
			report.PeakHourReceipts = count
		}
	}
	if err := rows.Err(); err != nil {
		return report, err
	}
	if !found {
		return report, ErrBusinessNotFound
	}
	return report, nil
}
