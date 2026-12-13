package models

import "time"

type Receipt struct {
	ExternalID    string        `json:"external_id"`
	SoldAt        time.Time     `json:"sold_at"`
	AmountKopecks int32         `json:"amount_kopecks"`
	Items         []ReceiptItem `json:"items,omitempty"`
}

type HourlySales struct {
	Hour           int   `json:"hour"`
	ReceiptCount   int64 `json:"receipt_count"`
	RevenueKopecks int64 `json:"revenue_kopecks"`
}

type SalesDay struct {
	Date                  string        `json:"date"`
	AverageReceiptKopecks *int64        `json:"average_receipt_kopecks"`
	ReceiptCount          int64         `json:"receipt_count"`
	RevenueKopecks        int64         `json:"revenue_kopecks"`
	PeakHour              *int          `json:"peak_hour"`
	PeakHourReceipts      int64         `json:"peak_hour_receipts"`
	Hourly                []HourlySales `json:"hourly"`
}

type DailySales struct {
	SalesDay
	Timezone     string    `json:"timezone"`
	PreviousWeek *SalesDay `json:"previous_week"`
}
