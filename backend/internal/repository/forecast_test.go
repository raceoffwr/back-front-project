package repository

import (
	"math"
	"testing"

	"github.com/raceoffwr/back-front-project/backend/internal/models"
)

func TestForecast(t *testing.T) {
	for _, tc := range []struct {
		values   []float64
		model    string
		portions int64
	}{
		{[]float64{2, 3}, "mean", 3},
		{[]float64{0, 0, 1}, "mean", 0},
		{[]float64{2, 2, 2, 2}, "mean", 2},
		{[]float64{4, 5, 4, 5, 4, 5}, "mean", 5},
		{[]float64{10, 20, 30, 40, 50, 60, 70, 80}, "ridge_trend", 88},
		{[]float64{40, 30, 20, 10}, "ridge_trend", 7},
	} {
		var history []demandSample
		for i, v := range tc.values {
			history = append(history, demandSample{float64(i - len(tc.values)), v})
		}
		f := forecast(history)
		if f.Model != tc.model || f.Portions != tc.portions || (f.ValidationMAE == nil) != (len(history) < 4) {
			t.Errorf("%v: %+v", history, f)
		}
	}
	if got := predict([]demandSample{{-51, 10}, {-50, 20}}, 0, true); got != 30 {
		t.Error(got)
	}
}

func TestPurchaseOverflowAndMissingPrice(t *testing.T) {
	p := models.PurchasePlan{Products: []models.ProductForecast{{ProductID: "p", Portions: math.MaxInt64}}}
	recipes := map[string][]models.Ingredient{"p": {{IngredientID: "i", Unit: "g", Quantity: 2}}}
	if err := buildPurchaseLines(&p, recipes, nil); err != ErrPurchaseOverflow {
		t.Fatal(err)
	}
	p.Products[0].Portions = 1
	onHand := int32(1)
	stock := map[string]models.Stock{"i": {Unit: "g", PackSize: 100, OnHand: &onHand}}
	if err := buildPurchaseLines(&p, recipes, stock); err != nil || p.TotalCost != nil || p.Ingredients[0].Packs != 1 || p.Ingredients[0].Cost != nil {
		t.Fatal(p, err)
	}
}
