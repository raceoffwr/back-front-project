package main

import (
	"encoding/json"
	"fmt"
	"slices"
	"strings"
	"testing"

	"github.com/raceoffwr/back-front-project/backend/internal/models"
)

func TestReceiptItemValidation(t *testing.T) {
	const url = "/api/businesses/00000000-0000-0000-0000-000000000001/receipts"
	router := newRouter(nil)
	item := `{"product_id":"latte","name":"Латте","quantity":1}`
	for _, items := range []string{
		`[{"product_id":"latte","name":"Латте","quantity":0}]`,
		`[{"product_id":"","name":"Латте","quantity":1}]`,
		`[{"product_id":"latte","name":" ","quantity":1}]`,
		`[` + item + `,` + item + `]`,
		`[` + strings.Repeat(item+",", 100) + item + `]`,
	} {
		body := `{"external_id":"a","sold_at":"2026-12-10T12:00:00Z","amount_kopecks":500,"items":` + items + `}`
		if w := request(router, "POST", url, body); w.Code != 400 {
			t.Errorf("invalid items: got %d, want 400", w.Code)
		}
	}
}

func TestMenuPopularityWithPostgres(t *testing.T) {
	router, cafe, other := salesFixture(t)
	const day = "/analytics/menu?date=2026-12-10"
	const morning = "2026-12-10T09:00:00+03:00"
	latte := models.ReceiptItem{ProductID: "latte", Name: "Латте", Quantity: 2}
	bun := models.ReceiptItem{ProductID: "bun", Name: "Булочка", Quantity: 1}
	post := func(company, id, soldAt string, status int, items ...models.ReceiptItem) {
		t.Helper()
		data, err := json.Marshal(items)
		if err != nil {
			t.Fatal(err)
		}
		body := fmt.Sprintf(`{"external_id":%q,"sold_at":%q,"amount_kopecks":35000,"items":%s}`, id, soldAt, data)
		w := request(router, "POST", company+"/receipts", body)
		if w.Code != status {
			t.Fatalf("receipt %s: got %d %s, want %d", id, w.Code, w.Body, status)
		}
	}
	get := func() models.MenuPopularity {
		t.Helper()
		w := request(router, "GET", cafe+day, "")
		var report models.MenuPopularity
		if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &report) != nil {
			t.Fatalf("get menu: %d %s", w.Code, w.Body)
		}
		if report.Date != "2026-12-10" || report.Timezone != "Europe/Moscow" || report.Dishes == nil {
			t.Fatalf("unexpected menu response: %s", w.Body)
		}
		return report
	}
	if empty := get(); empty.ReceiptCount != 0 || empty.ReceiptsWithItems != 0 || len(empty.Dishes) != 0 {
		t.Fatalf("empty day: %+v", empty)
	}
	post(cafe, "legacy", morning, 201)
	post(cafe, "r1", "2026-12-09T21:00:00Z", 201, bun, latte)
	post(cafe, "r1", "2026-12-10T00:00:00+03:00", 200, latte, bun)
	post(cafe, "r1", "2026-12-09T21:00:00Z", 409, latte)
	latte.Name, latte.Quantity = "Кофе латте", 1
	post(cafe, "r2", morning, 201, latte)
	post(other, "r1", morning, 201, bun)
	post(cafe, "tomorrow", "2026-12-10T21:00:00Z", 201, bun)

	report := get()
	want := []models.PopularDish{
		{ProductID: "latte", Name: "Кофе латте", UnitsSold: 3, ReceiptCount: 2},
		{ProductID: "bun", Name: "Булочка", UnitsSold: 1, ReceiptCount: 1},
	}
	if report.ReceiptCount != 3 || report.ReceiptsWithItems != 2 || !slices.Equal(report.Dishes, want) {
		t.Errorf("unexpected menu: %+v", report)
	}
	var specials []models.ReceiptItem
	for i := 0; i < 11; i++ {
		id := fmt.Sprintf("dish-%02d", i)
		specials = append(specials, models.ReceiptItem{ProductID: id, Name: id, Quantity: 5})
	}
	post(cafe, "specials", morning, 201, specials...)
	report = get()
	if len(report.Dishes) != 10 {
		t.Fatalf("got %d dishes, want top 10", len(report.Dishes))
	}
	for i, dish := range report.Dishes {
		if dish.ProductID != specials[i].ProductID || dish.UnitsSold != 5 {
			t.Errorf("unexpected rank %d: %+v", i+1, dish)
		}
	}
	for path, status := range map[string]int{
		cafe + "/analytics/menu?date=2026-02-31":                     400,
		"/api/businesses/00000000-0000-0000-0000-000000000000" + day: 404,
	} {
		if w := request(router, "GET", path, ""); w.Code != status {
			t.Errorf("GET %s: got %d, want %d", path, w.Code, status)
		}
	}
}
