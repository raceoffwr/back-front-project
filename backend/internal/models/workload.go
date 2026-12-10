package models

import "time"

type CashierShift struct {
	CashierID string    `json:"cashier_id"`
	StartsAt  time.Time `json:"starts_at"`
	EndsAt    time.Time `json:"ends_at"`
}

type CashierWorkloadHour struct {
	Hour                   int      `json:"hour"`
	ReceiptCount           int64    `json:"receipt_count"`
	CashierCount           int64    `json:"cashier_count"`
	CashierHours           float64  `json:"cashier_hours"`
	ReceiptsPerCashier     *float64 `json:"receipts_per_cashier"`
	ReceiptsPerCashierHour *float64 `json:"receipts_per_cashier_hour"`
}

type CashierWorkload struct {
	Date     string                `json:"date"`
	Timezone string                `json:"timezone"`
	Hourly   []CashierWorkloadHour `json:"hourly"`
}
