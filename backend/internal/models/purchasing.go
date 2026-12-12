package models

type ProductForecast struct {
	ProductID     string   `json:"product_id"`
	Name          string   `json:"name"`
	Portions      int64    `json:"portions"`
	Model         string   `json:"model"`
	ValidationMAE *float64 `json:"validation_mae_portions"`
}

type PurchaseLine struct {
	IngredientID string `json:"ingredient_id"`
	Name         string `json:"name"`
	Unit         string `json:"unit"`
	Required     int64  `json:"required"`
	OnHand       int32  `json:"on_hand"`
	Reserve      int32  `json:"reserve"`
	Deficit      int64  `json:"deficit"`
	PackSize     int32  `json:"pack_size"`
	Packs        int64  `json:"packs"`
	PackPrice    *int32 `json:"pack_price_kopecks"`
	Cost         *int64 `json:"cost_kopecks"`
}

type PurchasePlan struct {
	Date            string            `json:"date"`
	Timezone        string            `json:"timezone"`
	Status          string            `json:"status"`
	HistoryDates    []string          `json:"history_dates"`
	IncompleteDates []string          `json:"incomplete_dates"`
	NoSalesDates    []string          `json:"no_sales_dates"`
	Products        []ProductForecast `json:"products"`
	Ingredients     []PurchaseLine    `json:"ingredients"`
	MissingRecipes  []string          `json:"missing_recipes"`
	MissingStock    []string          `json:"missing_stock"`
	UnitConflicts   []string          `json:"unit_conflicts"`
	TotalCost       *int64            `json:"total_cost_kopecks"`
}
