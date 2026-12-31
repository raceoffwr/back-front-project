package models

import "time"

type StaffingRecommendations struct {
	HasSchedule                    bool           `json:"has_schedule"`
	Date                           string         `json:"date"`
	Timezone                       string         `json:"timezone"`
	HistoryDates                   []string       `json:"history_dates"`
	BaselineReceiptsPerCashierHour *float64       `json:"baseline_receipts_per_cashier_hour"`
	BaselineDays                   int            `json:"baseline_days"`
	Hourly                         []StaffingHour `json:"hourly"`
}

type ReinforcementInterval struct {
	StartsAt           time.Time `json:"starts_at"`
	EndsAt             time.Time `json:"ends_at"`
	AdditionalCashiers int       `json:"additional_cashiers"`
}

type DemandSample struct {
	Date     string `json:"date"`
	Receipts int64  `json:"receipts"`
}

type StaffingHour struct {
	Samples                []DemandSample          `json:"samples"`
	RecordedReceipts       int64                   `json:"recorded_receipts"`
	ScheduledHours         float64                 `json:"scheduled_hours"`
	Hour                   int                     `json:"hour"`
	ObservedDays           int                     `json:"observed_days"`
	PlanningReceipts       *int64                  `json:"planning_receipts"`
	RecommendedCashiers    *int                    `json:"recommended_cashiers"`
	ScheduledMinCashiers   int                     `json:"scheduled_min_cashiers"`
	AdditionalCashiers     *int                    `json:"additional_cashiers"`
	IsPeak                 bool                    `json:"is_peak"`
	ReinforcementIntervals []ReinforcementInterval `json:"reinforcement_intervals"`
}
