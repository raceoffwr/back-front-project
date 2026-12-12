package repository

import (
	"context"

	"github.com/raceoffwr/back-front-project/backend/internal/models"
)

// Each day has equal weight regardless of the polling frequency of the sensor.
func (s *SalesRepository) Metrics(ctx context.Context, id, date string) (models.MetricsReport, error) {
	report := models.MetricsReport{Date: date, Timezone: cashierTimezone, Metrics: []models.MetricSummary{}}
	rows, err := s.db.Query(ctx, `
 WITH days AS (
    SELECT source_id, metric, unit, (observed_at AT TIME ZONE $3)::date AS day,
           count(*) AS samples, avg(value::numeric) AS mean, min(value) AS minimum, max(value) AS maximum
    FROM metric_points WHERE business_id=$1
      AND observed_at >= ($2::date - 28)::timestamp AT TIME ZONE $3
      AND observed_at < ($2::date + 1)::timestamp AT TIME ZONE $3
    GROUP BY 1,2,3,4
 ), history AS (
    SELECT source_id,metric,unit,count(*) AS n,avg(mean)::float8 AS baseline,stddev_samp(mean)::float8 AS deviation
    FROM days WHERE day < LEAST($2::date,(CURRENT_TIMESTAMP AT TIME ZONE $3)::date) GROUP BY 1,2,3
 ), today AS (
    SELECT * FROM days WHERE day=$2::date
 )
 SELECT t.source_id,t.metric,t.unit,t.samples,t.mean::float8,t.minimum,t.maximum,coalesce(h.n,0),h.baseline,h.deviation
 FROM businesses b LEFT JOIN today t ON true LEFT JOIN history h USING(source_id,metric,unit)
 WHERE b.id=$1 ORDER BY t.source_id,t.metric,t.unit`, id, date, cashierTimezone)
	if err != nil {
		return report, err
	}
	defer rows.Close()
	found := false
	for rows.Next() {
		found = true
		// An existing business with no observations has one empty row.
		if rows.RawValues()[0] == nil {
			continue
		}
		var m models.MetricSummary
		var sigma *float64
		if err := rows.Scan(&m.SourceID, &m.Metric, &m.Unit, &m.Samples, &m.Mean, &m.Minimum, &m.Maximum, &m.BaselineDays, &m.Baseline, &sigma); err != nil {
			return report, err
		}
		m.Anomaly = "insufficient_history"
		if m.BaselineDays >= 7 {
			m.Anomaly = "normal"
			if m.Mean > *m.Baseline+3*(*sigma) {
				m.Anomaly = "high"
			}
			if m.Mean < *m.Baseline-3*(*sigma) {
				m.Anomaly = "low"
			}
		}
		report.Metrics = append(report.Metrics, m)
	}
	if err := rows.Err(); err != nil {
		return report, err
	}
	if !found {
		return report, ErrBusinessNotFound
	}
	return report, nil
}
