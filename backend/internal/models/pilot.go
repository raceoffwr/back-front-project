package models

// A missing wait or head count is different from a measured zero.
type PilotHour struct {
	Hour         int      `json:"hour"`
	Receipts     int64    `json:"receipts"`
	CashierHours float64  `json:"cashier_hours"`
	Visitors     *int64   `json:"visitors"`
	WaitSamples  int64    `json:"wait_samples"`
	MedianWait   *float64 `json:"median_wait_seconds"`
}

type PilotDay struct {
	Date         string      `json:"date"`
	CashierHours float64     `json:"cashier_hours"`
	Hourly       []PilotHour `json:"hourly"`
}

type PilotReport struct {
	Date     string     `json:"date"`
	Timezone string     `json:"timezone"`
	Days     []PilotDay `json:"days"`
}
