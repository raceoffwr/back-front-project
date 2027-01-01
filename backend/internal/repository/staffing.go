package repository

import (
	"context"
	"math"
	"slices"
	"time"

	"github.com/raceoffwr/back-front-project/backend/internal/models"
)

const historyWeeks = 4
const estimateWeeks = 8
const minObservedDays = 2

// Dates use calendar-day values at UTC midnight; "today" is the Moscow calendar date.
func comparableDates(target, today time.Time) []string {
	return previousWeekdays(target, today, historyWeeks)
}

func previousWeekdays(target, today time.Time, weeks int) []string {
	cutoff := target
	if today.Before(cutoff) {
		cutoff = today
	}
	last := cutoff.AddDate(0, 0, -1)
	offset := (int(last.Weekday()) - int(target.Weekday()) + 7) % 7
	last = last.AddDate(0, 0, -offset)
	dates := make([]string, 0, weeks)
	for len(dates) < weeks && last.Year() >= 1 {
		dates = append(dates, last.Format(time.DateOnly))
		last = last.AddDate(0, 0, -7)
	}
	return dates
}

func (s *SalesRepository) StaffingRecommendations(ctx context.Context, businessID, date string) (models.StaffingRecommendations, error) {
	return staffingPlan(ctx, s.db, businessID, date)
}

// For an import preview, db is the transaction containing the proposed shifts.
func staffingPlan(ctx context.Context, db queryer, businessID, date string) (models.StaffingRecommendations, error) {
	report := models.StaffingRecommendations{Date: date, Timezone: cashierTimezone}
	target, err := time.Parse(time.DateOnly, date)
	if err != nil {
		return report, err
	}
	zone, err := time.LoadLocation(cashierTimezone)
	if err != nil {
		return report, err
	}
	y, m, d := time.Now().In(zone).Date()
	history := previousWeekdays(target, time.Date(y, m, d, 0, 0, 0, 0, time.UTC), estimateWeeks)
	report.HistoryDates = history[:min(historyWeeks, len(history))]
	facts, err := cashierHours(ctx, db, businessID, append([]string{date}, history...), date)
	if err != nil {
		return report, err
	}
	buildStaffingPlan(&report, facts)
	estimateReceiptDemand(&report, history, target, facts)
	return report, nil
}

func buildStaffingPlan(report *models.StaffingRecommendations, facts map[string][]cashierHour) {
	var demand [24][]int64
	var history [24][]models.DemandSample
	var rates []float64
	for _, date := range report.HistoryDates {
		before := len(rates)
		for _, h := range facts[date] {
			if h.receipts > 0 || h.cashiers > 0 {
				demand[h.hour] = append(demand[h.hour], h.receipts)
				history[h.hour] = append(history[h.hour], models.DemandSample{Date: date, Receipts: h.receipts})
			}
			if h.minOnDuty > 0 && h.receipts > 0 {
				rates = append(rates, float64(h.receipts)/h.hours)
			}
		}
		if len(rates) > before {
			report.BaselineDays++
		}
	}
	if report.BaselineDays >= minObservedDays {
		slices.Sort(rates)
		middle := len(rates) / 2
		median := (rates[(len(rates)-1)/2] + rates[middle]) / 2
		report.BaselineReceiptsPerCashierHour = &median
	}
	var peak int64
	for _, target := range facts[report.Date] {
		samples := demand[target.hour]
		report.HasSchedule = report.HasSchedule || target.cashiers > 0
		h := models.StaffingHour{Samples: history[target.hour], RecordedReceipts: target.receipts, ScheduledHours: target.hours, Hour: target.hour, ObservedDays: len(samples), ScheduledMinCashiers: target.minOnDuty}
		if len(samples) >= minObservedDays {
			slices.Sort(samples)
			// Nearest-rank upper quartile of comparable days.
			volume := samples[(3*len(samples)-1)/4]
			h.PlanningReceipts = &volume
			peak = max(peak, volume)
			if rate := report.BaselineReceiptsPerCashierHour; rate != nil {
				required := max(1, int(math.Ceil(float64(volume) / *rate)))
				extra := max(0, required-target.minOnDuty)
				h.RecommendedCashiers = &required
				h.AdditionalCashiers = &extra
				h.ReinforcementIntervals = reinforcementIntervals(required, target.coverage)
			}
		}
		report.Hourly = append(report.Hourly, h)
	}
	for i := range report.Hourly {
		h := &report.Hourly[i]
		h.IsPeak = peak > 0 && h.PlanningReceipts != nil && *h.PlanningReceipts == peak
	}
}

func reinforcementIntervals(required int, coverage []coveragePeriod) []models.ReinforcementInterval {
	intervals := make([]models.ReinforcementInterval, 0)
	for _, span := range coverage {
		missing := required - span.OnDuty
		if missing <= 0 {
			continue
		}
		start, end := time.UnixMicro(span.StartMicros).UTC(), time.UnixMicro(span.EndMicros).UTC()
		// A handover can change the people on duty without changing the shortfall.
		if n := len(intervals); n > 0 {
			last := &intervals[n-1]
			if last.AdditionalCashiers == missing && last.EndsAt.Equal(start) {
				last.EndsAt = end
				continue
			}
		}
		intervals = append(intervals, models.ReinforcementInterval{
			StartsAt: start, EndsAt: end, AdditionalCashiers: missing,
		})
	}
	return intervals
}

// Use closed weeks in chronological order, keeping gaps and excluding the
// target. A shift with no sales is a measured zero, unlike a missing hour.
func estimateReceiptDemand(report *models.StaffingRecommendations, dates []string, target time.Time, facts map[string][]cashierHour) {
	var series [24][]demandSample
	for i := len(dates) - 1; i >= 0; i-- {
		day, err := time.Parse(time.DateOnly, dates[i])
		if err != nil || !day.Before(target) {
			continue
		}
		week := (day.Unix() - target.Unix()) / (7 * 86400)
		for _, hour := range facts[dates[i]] {
			if hour.cashiers == 0 && hour.receipts == 0 {
				continue
			}
			series[hour.hour] = append(series[hour.hour], demandSample{week: float64(week), portions: float64(hour.receipts)})
		}
	}
	for i := range report.Hourly {
		h := &report.Hourly[i]
		observations := series[h.Hour]
		// Suppress stale series and distant extrapolations.
		if h.PlanningReceipts == nil || len(observations) < 4 || observations[len(observations)-1].week < -2 {
			continue
		}
		count, model, mae := fitDemand(observations)
		h.Estimate = &models.DemandEstimate{
			Method: model, Receipts: count, Observations: len(observations),
			ValidationDays: len(observations) - 2, MeanAbsoluteError: *mae,
		}
	}
}
