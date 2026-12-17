package main

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/raceoffwr/back-front-project/backend/internal/models"
)

func batch(router http.Handler, path, content, body string) *httptest.ResponseRecorder {
	r := httptest.NewRequest("POST", path, strings.NewReader(body))
	r.Header.Set("Content-Type", content)
	w := httptest.NewRecorder()
	router.ServeHTTP(w, r)
	return w
}

func loadRows(t *testing.T, router http.Handler, path, body string, inserted, duplicates int) {
	t.Helper()
	w := batch(router, path, "application/json", body)
	var n struct{ Inserted, Duplicates int }
	if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &n) != nil || n.Inserted != inserted || n.Duplicates != duplicates {
		t.Fatalf("%s: got %d %s, expected %d inserted %d duplicates", path, w.Code, w.Body, inserted, duplicates)
	}
}

func readReport[T any](t *testing.T, r http.Handler, path string) T {
	t.Helper()
	var result T
	w := request(r, "GET", path, "")
	if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &result) != nil {
		t.Fatalf("%s: %d %s", path, w.Code, w.Body)
	}
	return result
}

func TestImportValidation(t *testing.T) {
	r := newRouter(nil)
	const base = "/api/businesses/00000000-0000-0000-0000-000000000001/imports/"
	for _, tc := range []struct {
		kind, content, body string
		code                int
	}{
		{"visitors", "text/plain", "[]", 415},
		{"visitors", "application/json", "[]", 400},
		{"visitors", "application/json", `[{"source_id":"gate","external_id":"a","observed_at":"2025-01-01T10:00:00Z"}]`, 400},
		{"visitors", "text/csv", "visitors,visitors\n2,3", 400},
		{"receipts", "application/json", `[{"amount_kopecks":-1}]`, 400},
		{"metrics", "application/json", `[{"unknown":5}]`, 400},
		{"service", "application/json", `[{"receipt_id":"a","queued_at":"2025-01-01T10:01:00Z","started_at":"2025-01-01T10:00:00Z","finished_at":"2025-01-01T10:01:00Z"}]`, 400},
		{"recipes", "application/json", `[{"product_id":"x","effective_on":"2025-01-01","ingredients":[{"ingredient_id":"q","quantity":1,"unit":"g"},{"ingredient_id":"q","quantity":1,"unit":"g"}]}]`, 400},
		{"stock", "application/json", `[{"ingredient_id":"q","name":"Milk","on_hand":1,"unit":"ml","pack_size":1,"stock_date":"2025-02-29"}]`, 400},
		{"cashier-shifts", "application/json", "[" + strings.Repeat("{},", 5000) + "{}]", 400},
		{"bad", "application/json", "[{}]", 400},
	} {
		for _, suffix := range []string{"", "/preview"} {
			if w := batch(r, base+tc.kind+suffix, tc.content, tc.body); w.Code != tc.code {
				t.Errorf("%s%s: got %d want %d", tc.kind, suffix, w.Code, tc.code)
			}
		}
	}
}

func TestImportPreviewWithPostgres(t *testing.T) {
	r, cafe, other := salesFixture(t)
	const first = `{"external_id":"a","sold_at":"2026-12-07T08:00:00Z","amount_kopecks":29000}`
	const second = `{"external_id":"b","sold_at":"2026-12-07T10:00:00Z","amount_kopecks":12550}`
	payload := "[" + first + "," + second + "," + second + "]"
	history := cafe + "/imports"
	url := history + "/receipts"
	preview := func(path, format, body string, want, dups, revenue int64) {
		t.Helper()
		w := batch(r, path+"/preview", format, body)
		var got map[string]int64
		if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &got) != nil || got["received"] != want+dups ||
			got["would_insert"] != want || got["duplicates"] != dups {
			t.Fatalf("preview: %d %s", w.Code, w.Body)
		}
		if _, ok := got["inserted"]; ok {
			t.Fatal("preview was reported as a save")
		}
		if v, ok := got["new_revenue_kopecks"]; ok != (revenue >= 0) || ok && v != revenue {
			t.Fatalf("revenue: %v", got)
		}
	}
	preview(url, "application/json", payload, 2, 1, 41550)
	preview(url, "application/json", payload, 2, 1, 41550)
	preview(history+"/cashier-shifts", "text/csv", "cashier_id,starts_at,ends_at\nA,2026-12-07T08:00:00Z,2026-12-07T12:00:00Z", 1, 0, -1)
	if len(readReport[[]any](t, r, history)) != 0 {
		t.Fatal("preview changed history")
	}
	loadRows(t, r, url, "["+first+"]", 1, 0)
	preview(url, "application/json", payload, 1, 2, 12550)
	preview(other+"/imports/receipts", "application/json", payload, 2, 1, 41550)
	for _, tc := range []struct {
		body string
		code int
		msg  string
	}{
		{"[" + second + "," + strings.Replace(first, "29000", "10", 1) + "]", 409, "Запись 2"},
		{"[" + second + "," + strings.Replace(first, "29000", "10.25", 1) + "]", 400, "целых копейках"},
	} {
		w := batch(r, url+"/preview", "application/json", tc.body)
		if w.Code != tc.code || !strings.Contains(w.Body.String(), tc.msg) {
			t.Fatal(w.Code, w.Body)
		}
	}
	if len(readReport[[]any](t, r, history)) != 1 {
		t.Fatal("preview saved a batch")
	}
	daily := readReport[struct {
		Revenue int64 `json:"revenue_kopecks"`
	}](t, r, cafe+"/analytics/daily?date=2026-12-07")
	if daily.Revenue != 29000 {
		t.Fatal("preview changed daily revenue", daily)
	}
	loadRows(t, r, url, payload, 1, 2)
	preview(url, "application/json", payload, 0, 3, 0)
}

func TestOperationsWithPostgres(t *testing.T) {
	r, cafe, other := salesFixture(t)
	const path = "/analytics/operations?date=2025-01-01"
	base := cafe + "/imports/"
	const receipt = `{"external_id":"a","sold_at":"2024-12-31T21:00:00Z","amount_kopecks":35000}`
	const another = `{"external_id":"b","sold_at":"2024-12-31T21:10:00Z","amount_kopecks":5000}`
	loadRows(t, r, base+"receipts", "["+receipt+","+receipt+"]", 1, 1)
	if w := request(r, "POST", cafe+"/receipts", receipt); w.Code != 200 {
		t.Fatal(w.Code, w.Body)
	}
	conflict := "[" + another + "," + strings.Replace(receipt, "35000", "500", 1) + "]"
	if w := batch(r, base+"receipts", "application/json", conflict); w.Code != 409 || !strings.Contains(w.Body.String(), "2") {
		t.Fatal(w.Code, w.Body)
	}
	loadRows(t, r, other+"/imports/receipts", "["+another+"]", 1, 0)
	loadRows(t, r, base+"cashier-shifts", `[{"cashier_id":"s","starts_at":"2024-12-31T20:00:00Z","ends_at":"2024-12-31T21:30:00Z"}]`, 1, 0)
	csv := "\ufeffsource_id,external_id,observed_at,visitors\ngate,1,2024-12-31T21:00:00Z,5\ngate,2,2024-12-31T21:30:00Z,5\ngate,3,2025-01-01T01:00:00+03:00,10\ngate,4,2025-01-01T02:00:00+03:00,0\ngate,5,2025-01-01T21:00:00Z,88"
	if w := batch(r, base+"visitors", "text/csv; charset=utf-8", csv); w.Code != 200 {
		t.Fatal(w.Code, w.Body)
	}
	loadRows(t, r, base+"visitors", `[{"source_id":"gate","external_id":"1","observed_at":"2025-01-01T00:00:00+03:00","visitors":5}]`, 0, 1)
	loadRows(t, r, base+"service", `[
 {"receipt_id":"a","queued_at":"2024-12-31T20:59:30Z","started_at":"2024-12-31T21:00:00Z","finished_at":"2024-12-31T21:04:00Z"},
 {"receipt_id":"b","started_at":"2024-12-31T21:05:00Z","finished_at":"2024-12-31T21:06:00Z"},
 {"receipt_id":"c","started_at":"2024-12-31T21:07:00Z","finished_at":"2024-12-31T21:08:00Z"},
 {"receipt_id":"d","queued_at":"2025-01-01T20:58:00Z","started_at":"2025-01-01T20:59:00Z","finished_at":"2025-01-01T21:01:00Z"}]`, 4, 0)
	report := readReport[models.Operations](t, r, cafe+path)
	if len(report.Hourly) != 24 || report.VisitorHours != 3 || *report.Visitors != 20 || fmt.Sprint(report.VisitorPeakHours) != "[0 1]" || report.Receipts != 1 || report.Revenue != 35000 || report.Services != 4 || *report.MeanService != 120 || *report.MeanWait != 45 || report.MatchedReceipts != 1 || report.OverTarget != 1 || len(report.Findings) != 3 {
		t.Fatalf("%+v", report)
	}
	h := report.Hourly[0]
	if *h.ReceiptsPer100 != 10 || h.CashierHours != 0.5 || *h.P90Service != 204 || report.Hourly[2].ReceiptsPer100 != nil || *report.Hourly[2].Visitors != 0 || report.Hourly[3].Visitors != nil {
		t.Fatal(h)
	}
	if got := readReport[models.Operations](t, r, cafe+path+"&service_target_seconds=240"); got.OverTarget != 0 || len(got.Findings) != 2 {
		t.Fatal(got)
	}
	if got := readReport[models.Operations](t, r, other+path); got.Visitors != nil || got.Services != 0 || got.MeanWait != nil || got.Findings[0].Code != "sales_without_shift" {
		t.Fatal(got)
	}
}

func TestMetricsWithPostgres(t *testing.T) {
	r, cafe, other := salesFixture(t)
	path := "/analytics/metrics?date=2025-01-08"
	var rows []string
	for day := 1; day <= 8; day++ {
		value := 20
		if day == 8 {
			value = 35
		}
		rows = append(rows, fmt.Sprintf(`{"source_id":"sensor","metric":"temperature","observed_at":"2025-01-%02dT10:00:00Z","value":%d,"unit":"C"}`, day, value))
	}
	rows = append(rows, `{"source_id":"sensor","metric":"temperature","observed_at":"2025-01-08T11:00:00Z","value":50,"unit":"F"}`)
	loadRows(t, r, cafe+"/imports/metrics", "["+strings.Join(rows, ",")+"]", 9, 0)
	metrics := readReport[models.MetricsReport](t, r, cafe+path).Metrics
	if len(metrics) != 2 || metrics[0].Anomaly != "high" || metrics[0].Mean != 35 || *metrics[0].Baseline != 20 || metrics[1].Anomaly != "insufficient_history" {
		t.Fatal(metrics)
	}
	if m := readReport[models.MetricsReport](t, r, other+path).Metrics; m == nil || len(m) != 0 {
		t.Fatal(m)
	}
}

func TestPurchasingWithPostgres(t *testing.T) {
	r, cafe, other := salesFixture(t)
	const path = "/analytics/purchasing?date=2025-03-31"
	base := cafe + "/imports/"
	const sales = `[
 {"external_id":"a","sold_at":"2025-03-16T21:00:00Z","amount_kopecks":20000,"items":[{"product_id":"latte","name":"Латте","quantity":2},{"product_id":"tea","name":"Чай","quantity":2}]},
 {"external_id":"b","sold_at":"2025-03-24T11:00:00Z","amount_kopecks":30000,"items":[{"product_id":"latte","name":"Латте L","quantity":4}]},
 {"external_id":"c","sold_at":"2025-03-10T11:00:00Z","amount_kopecks":40000,"items":[{"product_id":"cake","name":"Торт","quantity":90}]},
 {"external_id":"d","sold_at":"2025-03-10T12:00:00Z","amount_kopecks":100},
 {"external_id":"e","sold_at":"2025-03-31T12:00:00Z","amount_kopecks":100,"items":[{"product_id":"cake","name":"Торт","quantity":100}]},
 {"external_id":"f","sold_at":"2025-03-25T13:00:00Z","amount_kopecks":100,"items":[{"product_id":"cake","name":"Торт","quantity":100}]}]`
	loadRows(t, r, base+"receipts", sales, 6, 0)
	loadRows(t, r, base+"receipts", sales, 0, 6)
	const recipes = `[
 {"product_id":"latte","effective_on":"2025-03-01","ingredients":[{"ingredient_id":"milk","unit":"ml","quantity":100}]},
 {"product_id":"latte","effective_on":"2025-03-31","ingredients":[{"ingredient_id":"milk","unit":"ml","quantity":200}]},
 {"product_id":"latte","effective_on":"2025-04-01","ingredients":[{"ingredient_id":"milk","unit":"ml","quantity":500}]}]`
	loadRows(t, r, base+"recipes", recipes, 3, 0)
	loadRows(t, r, base+"stock", `[{"ingredient_id":"milk","stock_date":"2025-03-30","name":"Молоко","unit":"ml","on_hand":10000,"pack_size":500}]`, 1, 0)
	p := readReport[models.PurchasePlan](t, r, cafe+path)
	if p.Status != "partial" || p.TotalCost != nil || len(p.HistoryDates) != 2 || fmt.Sprint(p.IncompleteDates) != "[2025-03-10]" || len(p.NoSalesDates) != 5 || fmt.Sprint(p.MissingStock) != "[milk]" || fmt.Sprint(p.MissingRecipes) != "[tea]" || len(p.Products) != 2 || p.Products[0].Name != "Латте L" || p.Products[1].Portions != 1 {
		t.Fatalf("%+v", p)
	}
	loadRows(t, r, base+"recipes", `[{"product_id":"tea","effective_on":"2025-01-01","ingredients":[{"ingredient_id":"milk","unit":"ml","quantity":50}]}]`, 1, 0)
	const stock = `[{"ingredient_id":"milk","stock_date":"2025-03-31","name":"Молоко","unit":"ml","on_hand":200,"reserve":100,"pack_size":500,"pack_price_kopecks":7000}]`
	loadRows(t, r, base+"stock", stock, 1, 0)
	loadRows(t, r, base+"stock", stock, 0, 1)
	p = readReport[models.PurchasePlan](t, r, cafe+path)
	if p.Status != "ready" || p.TotalCost == nil || *p.TotalCost != 14000 || len(p.Ingredients) != 1 {
		t.Fatalf("%+v", p)
	}
	line := p.Ingredients[0]
	if line.Required != 650 || line.Deficit != 550 || line.Packs != 2 || *line.Cost != 14000 {
		t.Fatal(line)
	}
	loadRows(t, r, base+"recipes", `[{"product_id":"tea","effective_on":"2025-03-31","ingredients":[{"ingredient_id":"milk","unit":"g","quantity":50}]}]`, 1, 0)
	p = readReport[models.PurchasePlan](t, r, cafe+path)
	if p.Status != "partial" || fmt.Sprint(p.UnitConflicts) != "[milk]" || len(p.Ingredients) > 0 || p.TotalCost != nil {
		t.Fatal(p)
	}
	p = readReport[models.PurchasePlan](t, r, other+path)
	if p.Status != "insufficient_history" || len(p.Products) > 0 || p.TotalCost != nil {
		t.Fatal(p)
	}
}

func TestUnknownBusinessWithPostgres(t *testing.T) {
	r, _, _ := salesFixture(t)
	const base = "/api/businesses/00000000-0000-0000-0000-000000000001"
	for _, name := range []string{"metrics", "operations", "purchasing"} {
		if w := request(r, "GET", base+"/analytics/"+name+"?date=2025-03-31", ""); w.Code != 404 {
			t.Fatal(name, w.Code, w.Body)
		}
	}
	if w := batch(r, base+"/imports/service", "application/json", `[{"receipt_id":"a","started_at":"2025-01-01T10:00:00Z","finished_at":"2025-01-01T10:01:00Z"}]`); w.Code != 404 {
		t.Fatal(w.Code, w.Body)
	}
}

func TestConcurrentRetriesWithPostgres(t *testing.T) {
	r, cafe, _ := salesFixture(t)
	const rows = `[{"source_id":"gate","external_id":"a","observed_at":"2025-01-01T10:00:00Z","visitors":3}]`
	const clients = 8
	responses := make(chan *httptest.ResponseRecorder, clients)
	for range clients {
		go func() { responses <- batch(r, cafe+"/imports/visitors", "application/json", rows) }()
	}
	var added, skipped int
	for range clients {
		w := <-responses
		var result struct{ Inserted, Duplicates int }
		if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &result) != nil {
			t.Errorf("%d %s", w.Code, w.Body)
			continue
		}
		added += result.Inserted
		skipped += result.Duplicates
	}
	if added != 1 || skipped != clients-1 {
		t.Fatal(added, skipped)
	}
}

func TestFullBatchWithPostgres(t *testing.T) {
	r, cafe, _ := salesFixture(t)
	var buf strings.Builder
	buf.WriteString("external_id,sold_at,amount_kopecks,items\n")
	for i := range 5000 {
		fmt.Fprintf(&buf, `%d,2025-01-01T09:00:00Z,300,"[{""product_id"":""a"",""name"":""Чай"",""quantity"":1}]"
`, i)
	}
	w := batch(r, cafe+"/imports/receipts", "text/csv", buf.String())
	if w.Code != 200 || !strings.Contains(w.Body.String(), `"inserted":5000`) {
		t.Fatal(w.Code, w.Body)
	}
	report := readReport[models.MenuPopularity](t, r, cafe+"/analytics/menu?date=2025-01-01")
	if report.ReceiptsWithItems != 5000 || report.Dishes[0].UnitsSold != 5000 {
		t.Fatal(report)
	}
}
