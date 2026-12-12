package repository

import (
	"context"

	"github.com/jackc/pgx/v5"
	"github.com/raceoffwr/back-front-project/backend/internal/models"
)

// Aggregate different event streams before combining them. A receipt can be
// matched to service across midnight without changing its sale hour.
func (s *SalesRepository) Operations(ctx context.Context, id, date string, target int) (models.Operations, error) {
	report := models.Operations{Date: date, Timezone: cashierTimezone, ServiceTarget: target,
		VisitorPeakHours: []int{}, Findings: []models.Finding{}, Hourly: make([]models.OperationsHour, 24)}
	tx, err := s.db.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly})
	if err != nil {
		return report, err
	}
	defer tx.Rollback(context.Background())
	facts, err := cashierHours(ctx, tx, id, []string{date}, "")
	if err != nil {
		return report, err
	}
	rows, err := tx.Query(ctx, `
 WITH bounds AS (
    SELECT $2::date::timestamp AT TIME ZONE $3 AS lo,
           ($2::date + 1)::timestamp AT TIME ZONE $3 AS hi
 ), visits AS (
    SELECT EXTRACT(hour FROM observed_at AT TIME ZONE $3)::int AS hour, sum(visitors) AS visitors
    FROM visitor_counts CROSS JOIN bounds
    WHERE business_id=$1 AND observed_at >= lo AND observed_at < hi GROUP BY 1
 ), events AS (
    SELECT EXTRACT(hour FROM started_at AT TIME ZONE $3)::int AS hour, r.external_id,
           EXTRACT(epoch FROM finished_at-started_at)::float8 AS duration,
           EXTRACT(epoch FROM started_at-queued_at)::float8 AS wait
    FROM service_events e CROSS JOIN bounds
    LEFT JOIN receipts r ON r.business_id=e.business_id AND r.external_id=e.receipt_id
    WHERE e.business_id=$1 AND started_at >= lo AND started_at < hi
 )
 SELECT hour, visitors, count(duration), count(external_id), avg(duration),
        percentile_cont(0.90) WITHIN GROUP (ORDER BY duration), count(wait), avg(wait),
        count(*) FILTER (WHERE duration > $4)
 FROM generate_series(0,23) AS h(hour) LEFT JOIN visits USING (hour) LEFT JOIN events USING (hour)
 GROUP BY hour, visitors ORDER BY hour`, id, date, cashierTimezone, target)
	if err != nil {
		return report, err
	}
	defer rows.Close()
	for rows.Next() {
		var h models.OperationsHour
		if err := rows.Scan(&h.Hour, &h.Visitors, &h.Services, &h.MatchedReceipts, &h.MeanService, &h.P90Service,
			&h.WaitSamples, &h.MeanWait, &h.OverTarget); err != nil {
			return report, err
		}
		sales := facts[date][h.Hour]
		h.Receipts, h.Revenue, h.CashierHours = sales.receipts, sales.revenue, sales.hours
		report.Hourly[h.Hour] = h
	}
	if err := rows.Err(); err != nil {
		return report, err
	}
	if err := tx.Commit(ctx); err != nil {
		return report, err
	}
	summarizeOperations(&report)
	return report, nil
}

func summarizeOperations(r *models.Operations) {
	var peak int64
	var totalService, totalWait float64
	for i := range r.Hourly {
		h := &r.Hourly[i]
		r.Receipts += h.Receipts
		r.Revenue += h.Revenue
		r.Services += h.Services
		r.MatchedReceipts += h.MatchedReceipts
		r.WaitSamples += h.WaitSamples
		r.OverTarget += h.OverTarget
		if h.MeanService != nil {
			totalService += *h.MeanService * float64(h.Services)
		}
		if h.MeanWait != nil {
			totalWait += *h.MeanWait * float64(h.WaitSamples)
		}
		if h.Visitors != nil {
			r.VisitorHours++
			if r.Visitors == nil {
				r.Visitors = new(int64)
			}
			*r.Visitors += *h.Visitors
			if *h.Visitors > 0 {
				ratio := 100 * float64(h.Receipts) / float64(*h.Visitors)
				h.ReceiptsPer100 = &ratio
				if *h.Visitors > peak {
					peak = *h.Visitors
					r.VisitorPeakHours = r.VisitorPeakHours[:0]
				}
				if *h.Visitors == peak {
					r.VisitorPeakHours = append(r.VisitorPeakHours, h.Hour)
				}
			}
		}
		add := func(code, action string) {
			r.Findings = append(r.Findings, models.Finding{Code: code, Hour: h.Hour, Action: action})
		}
		if h.Receipts > 0 && h.CashierHours == 0 {
			add("sales_without_shift", "Проверьте выгрузку смен. За этот час есть чеки, но нет ни одной смены.")
		}
		if h.Services > h.MatchedReceipts {
			add("unmatched_service", "Сверьте идентификаторы заказов с кассой и проверьте загрузку чеков.")
		}
		if h.Services >= 3 && h.OverTarget*3 >= h.Services {
			add("slow_service", "Минимум треть заказов обслуживали дольше цели. Проверьте задержки и сравните смену с рекомендацией по кассирам.")
		}
	}
	if r.Services > 0 {
		m := totalService / float64(r.Services)
		r.MeanService = &m
	}
	if r.WaitSamples > 0 {
		m := totalWait / float64(r.WaitSamples)
		r.MeanWait = &m
	}
}
