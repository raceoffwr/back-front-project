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
