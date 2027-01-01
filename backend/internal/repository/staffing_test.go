package repository

import (
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/raceoffwr/back-front-project/backend/internal/models"
)

func TestComparableDatesExcludeIncompleteDays(t *testing.T) {
	today := time.Date(2025, 3, 24, 0, 0, 0, 0, time.UTC) // Monday
	for _, test := range []struct{ target, recent string }{
		{"2025-03-17", "2025-03-10"}, {"2025-03-24", "2025-03-17"},
		{"2025-06-02", "2025-03-17"}, {"2025-06-01", "2025-03-23"},
	} {
		day, err := time.Parse(time.DateOnly, test.target)
		if err != nil {
			t.Fatal(err)
		}
		got := comparableDates(day, today)
		if len(got) != 4 || got[0] != test.recent || !slices.IsSortedFunc(got, func(a, b string) int { return strings.Compare(b, a) }) {
			t.Errorf("history for %s: %v", test.target, got)
		}
	}
}

func TestStaffingNeedsReliableShiftHistory(t *testing.T) {
	report := models.StaffingRecommendations{Date: "target", HistoryDates: []string{"first", "second"}}
	short := []cashierHour{{hour: 9, receipts: 3, cashiers: 1, hours: 0.25}, {hour: 10, receipts: 3}}
	buildStaffingPlan(&report, map[string][]cashierHour{
		"first": short, "second": short, "target": {{hour: 9}, {hour: 10}},
	})
	for _, h := range report.Hourly {
		if h.PlanningReceipts == nil || *h.PlanningReceipts != 3 || !h.IsPeak ||
			h.RecommendedCashiers != nil || h.AdditionalCashiers != nil {
			t.Errorf("demand with unreliable staffing: %+v", h)
		}
	}
}

func TestDemandEstimateUsesPastOnlyAndKeepsPlanningTarget(t *testing.T) {
	day := time.Date(2026, 12, 7, 0, 0, 0, 0, time.UTC)
	history := previousWeekdays(day, day, 8)
	facts := map[string][]cashierHour{}
	for i, date := range history {
		facts[date] = []cashierHour{{hour: 11, receipts: int64(32 - 3*i)}, {hour: 12, receipts: 10}, {hour: 14, cashiers: 1}}
		if i < 3 {
			facts[date] = append(facts[date], cashierHour{hour: 13, receipts: 3})
		}
		if i >= 3 {
			facts[date] = append(facts[date], cashierHour{hour: 15, receipts: 8})
		}
	}
	target := day.Format(time.DateOnly)
	facts[target] = []cashierHour{{hour: 11, receipts: 500}, {hour: 12}, {hour: 13}, {hour: 14}, {hour: 15}}
	report := models.StaffingRecommendations{Date: target, HistoryDates: history[:4]}
	buildStaffingPlan(&report, facts)
	original := *report.Hourly[0].PlanningReceipts
	estimateReceiptDemand(&report, append([]string{target}, history...), day, facts)
	trend, flat := report.Hourly[0].Estimate, report.Hourly[1].Estimate
	if trend == nil || trend.Method != "ridge_trend" || trend.Receipts != 34 || trend.Observations != 8 || trend.ValidationDays != 6 || trend.MeanAbsoluteError <= 0 || *report.Hourly[0].PlanningReceipts != original {
		t.Fatalf("trend: %+v", trend)
	}
	if flat == nil || flat.Method != "mean" || flat.Receipts != 10 || flat.MeanAbsoluteError != 0 {
		t.Fatalf("constant: %+v", flat)
	}
	if report.Hourly[2].Estimate != nil || report.Hourly[3].Estimate == nil || report.Hourly[3].Estimate.Receipts != 0 || report.Hourly[4].Estimate != nil {
		t.Fatal("missing, zero or stale observations misclassified")
	}
}
