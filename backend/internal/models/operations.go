package models

import "time"

type VisitorCount struct {
	SourceID   string    `json:"source_id"`
	ExternalID string    `json:"external_id"`
	ObservedAt time.Time `json:"observed_at"`
	Visitors   *int32    `json:"visitors"`
}

type ServiceEvent struct {
	ReceiptID  string     `json:"receipt_id"`
	QueuedAt   *time.Time `json:"queued_at,omitempty"`
	StartedAt  time.Time  `json:"started_at"`
	FinishedAt time.Time  `json:"finished_at"`
}

type MetricPoint struct {
	SourceID   string    `json:"source_id"`
	Metric     string    `json:"metric"`
	ObservedAt time.Time `json:"observed_at"`
	Unit       string    `json:"unit"`
	Value      *float64  `json:"value"`
}

type Ingredient struct {
	IngredientID string `json:"ingredient_id"`
	Unit         string `json:"unit"`
	Quantity     int32  `json:"quantity"`
}

type Recipe struct {
	ProductID   string       `json:"product_id"`
	EffectiveOn string       `json:"effective_on"`
	Ingredients []Ingredient `json:"ingredients"`
}

type Stock struct {
	IngredientID string `json:"ingredient_id"`
	Date         string `json:"stock_date"`
	Name         string `json:"name"`
	Unit         string `json:"unit"`
	OnHand       *int32 `json:"on_hand"`
	Reserve      int32  `json:"reserve"`
	PackSize     int32  `json:"pack_size"`
	PackPrice    *int32 `json:"pack_price_kopecks,omitempty"`
}

type OperationsHour struct {
	Hour            int      `json:"hour"`
	Visitors        *int64   `json:"visitors"`
	Receipts        int64    `json:"receipts"`
	Revenue         int64    `json:"revenue_kopecks"`
	ReceiptsPer100  *float64 `json:"receipts_per_100_visitors"`
	CashierHours    float64  `json:"cashier_hours"`
	Services        int64    `json:"services"`
	MatchedReceipts int64    `json:"matched_receipts"`
	MeanService     *float64 `json:"mean_service_seconds"`
	P90Service      *float64 `json:"p90_service_seconds"`
	WaitSamples     int64    `json:"wait_samples"`
	MeanWait        *float64 `json:"mean_wait_seconds"`
	OverTarget      int64    `json:"over_target"`
}

type Finding struct {
	Code   string `json:"code"`
	Hour   int    `json:"hour"`
	Action string `json:"action"`
}

type Operations struct {
	Date             string           `json:"date"`
	Timezone         string           `json:"timezone"`
	ServiceTarget    int              `json:"service_target_seconds"`
	Visitors         *int64           `json:"visitors"`
	Receipts         int64            `json:"receipts"`
	Revenue          int64            `json:"revenue_kopecks"`
	Services         int64            `json:"services"`
	MeanService      *float64         `json:"mean_service_seconds"`
	MeanWait         *float64         `json:"mean_wait_seconds"`
	WaitSamples      int64            `json:"wait_samples"`
	MatchedReceipts  int64            `json:"matched_receipts"`
	OverTarget       int64            `json:"over_target"`
	VisitorHours     int              `json:"visitor_hours"`
	VisitorPeakHours []int            `json:"visitor_peak_hours"`
	Hourly           []OperationsHour `json:"hourly"`
	Findings         []Finding        `json:"findings"`
}

type MetricSummary struct {
	SourceID     string   `json:"source_id"`
	Metric       string   `json:"metric"`
	Unit         string   `json:"unit"`
	Samples      int64    `json:"samples"`
	Mean         float64  `json:"mean"`
	Minimum      float64  `json:"min"`
	Maximum      float64  `json:"max"`
	BaselineDays int      `json:"baseline_days"`
	Baseline     *float64 `json:"baseline_mean"`
	Anomaly      string   `json:"anomaly"`
}

type MetricsReport struct {
	Date     string          `json:"date"`
	Timezone string          `json:"timezone"`
	Metrics  []MetricSummary `json:"metrics"`
}
