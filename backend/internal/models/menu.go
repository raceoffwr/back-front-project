package models

type ReceiptItem struct {
	ProductID string `json:"product_id"`
	Name      string `json:"name"`
	Quantity  int32  `json:"quantity"`
}

type PopularDish struct {
	ProductID    string `json:"product_id"`
	Name         string `json:"name"`
	UnitsSold    int64  `json:"units_sold"`
	ReceiptCount int64  `json:"receipt_count"`
}

type MenuPopularity struct {
	Date              string        `json:"date"`
	Timezone          string        `json:"timezone"`
	ReceiptCount      int64         `json:"receipt_count"`
	ReceiptsWithItems int64         `json:"receipts_with_items"`
	Dishes            []PopularDish `json:"dishes"`
}
