package repository

import (
	"context"
	"errors"
	"time"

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

func newSalesDay(date string) models.SalesDay {
	day := models.SalesDay{Date: date, Hourly: make([]models.HourlySales, 24)}
	for hour := range day.Hourly {
		day.Hourly[hour].Hour = hour
	}
	return day
}

// Round half a kopeck up without converting monetary amounts to floating point.
func finishSalesDay(day *models.SalesDay) {
	n := day.ReceiptCount
	if n == 0 {
		return
	}
	avg := day.RevenueKopecks / n
	if day.RevenueKopecks%n >= n-n/2 {
		avg++
	}
	day.AverageReceiptKopecks = &avg
}

func (s *SalesRepository) DailySales(ctx context.Context, businessID, date string) (models.DailySales, error) {
	report := models.DailySales{SalesDay: newSalesDay(date), Timezone: "Europe/Moscow"}
	requested, err := time.Parse(time.DateOnly, date)
	if err != nil {
		return report, err
	}
	dates := []string{date}
	if previous := requested.AddDate(0, 0, -7); previous.Year() >= 1 {
		dates = append(dates, previous.Format(time.DateOnly))
	}

	// One snapshot for both dates. Separate local midnight bounds keep the
	// (business_id, sold_at) index usable without scanning intervening days.
	rows, err := s.db.Query(ctx, `
        SELECT d.day_key, EXTRACT(HOUR FROM r.sold_at AT TIME ZONE $3)::int AS hour,
               COUNT(r.sold_at), COALESCE(SUM(r.amount_kopecks), 0)
        FROM businesses b CROSS JOIN unnest($2::text[]) AS d(day_key)
        LEFT JOIN receipts r ON r.business_id=b.id
          AND r.sold_at >= (d.day_key::date::timestamp AT TIME ZONE $3)
          AND r.sold_at < ((d.day_key::date+1)::timestamp AT TIME ZONE $3)
        WHERE b.id=$1
        GROUP BY d.day_key, hour ORDER BY d.day_key, hour`, businessID, dates, report.Timezone)
	if err != nil {
		return report, err
	}
	defer rows.Close()

	found := false
	for rows.Next() {
		found = true
		var key string
		var hour *int
		var count, revenue int64
		if err := rows.Scan(&key, &hour, &count, &revenue); err != nil {
			return report, err
		}
		if hour == nil {
			continue
		}
		day := &report.SalesDay
		if key != date {
			if report.PreviousWeek == nil {
				previous := newSalesDay(key)
				report.PreviousWeek = &previous
			}
			day = report.PreviousWeek
		}
		day.Hourly[*hour].ReceiptCount = count
		day.Hourly[*hour].RevenueKopecks = revenue
		day.ReceiptCount += count
		day.RevenueKopecks += revenue
		if count > day.PeakHourReceipts {
			day.PeakHour = hour
			day.PeakHourReceipts = count
		}
	}
	if err := rows.Err(); err != nil {
		return report, err
	}
	if !found {
		return report, ErrBusinessNotFound
	}
	finishSalesDay(&report.SalesDay)
	if report.PreviousWeek != nil {
		finishSalesDay(report.PreviousWeek)
	}
	return report, nil
}
