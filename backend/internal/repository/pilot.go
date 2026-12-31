package repository

import (
	"context"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/raceoffwr/back-front-project/backend/internal/models"
)

// Pilot returns two consecutive weeks in a single snapshot. Group wait samples
// by queue entry (a guest arriving at 12:59 may be served after 13:00).
func (s *SalesRepository) Pilot(ctx context.Context, id, date string) (models.PilotReport, error) {
	report := models.PilotReport{Date: date, Timezone: cashierTimezone}
	end, err := time.Parse(time.DateOnly, date)
	if err != nil {
		return report, err
	}
	var dates []string
	for i := 13; i >= 0; i-- {
		d := end.AddDate(0, 0, -i)
		if d.Year() >= 1 {
			dates = append(dates, d.Format(time.DateOnly))
		}
	}
	tx, err := s.db.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly})
	if err != nil {
		return report, err
	}
	defer tx.Rollback(context.Background())
	facts, err := cashierHours(ctx, tx, id, dates, "")
	if err != nil {
		return report, err
	}
	for _, d := range dates {
		day := models.PilotDay{Date: d}
		for _, f := range facts[d] {
			day.CashierHours += f.hours
			day.Hourly = append(day.Hourly, models.PilotHour{Hour: f.hour, Receipts: f.receipts, CashierHours: f.hours})
		}
		report.Days = append(report.Days, day)
	}
	rows, err := tx.Query(ctx, `
 WITH bounds AS (
  SELECT $2::date::timestamp AT TIME ZONE $4 AS lo, ($3::date+1)::timestamp AT TIME ZONE $4 AS hi
 ), waits AS (
  SELECT (queued_at AT TIME ZONE $4)::date - $2::date AS i,
         extract(hour FROM queued_at AT TIME ZONE $4)::int AS h, count(*) AS samples,
         percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM started_at - queued_at)::float8) AS median
  FROM service_events CROSS JOIN bounds
  WHERE business_id=$1 AND queued_at>=lo AND queued_at<hi GROUP BY 1,2
 ), visits AS (
  SELECT (observed_at AT TIME ZONE $4)::date - $2::date AS i,
         extract(hour FROM observed_at AT TIME ZONE $4)::int AS h, sum(visitors) AS total
  FROM visitor_counts CROSS JOIN bounds
  WHERE business_id=$1 AND observed_at>=lo AND observed_at<hi GROUP BY 1,2
 )
 SELECT i,h,coalesce(samples,0),median,total FROM waits FULL JOIN visits USING(i,h)`, id, dates[0], date, cashierTimezone)
	if err != nil {
		return report, err
	}
	defer rows.Close()
	for rows.Next() {
		var i, h int
		var samples int64
		var median *float64
		var visitors *int64
		if err := rows.Scan(&i, &h, &samples, &median, &visitors); err != nil {
			return report, err
		}
		target := &report.Days[i].Hourly[h]
		target.WaitSamples, target.MedianWait, target.Visitors = samples, median, visitors
	}
	if err := rows.Err(); err != nil {
		return report, err
	}
	return report, tx.Commit(ctx)
}
