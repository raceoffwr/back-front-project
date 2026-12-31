package main

import (
	"strings"
	"testing"

	"github.com/raceoffwr/back-front-project/backend/internal/models"
)

func TestCafeAtomicPreviewAndRollback(t *testing.T) {
	r, cafe, other := salesFixture(t)
	const receipt = `{"external_id":"a","sold_at":"2025-03-31T12:15:00+03:00","amount_kopecks":25000}`
	const shift = `{"cashier_id":"aa","starts_at":"2025-03-31T12:00:00+03:00","ends_at":"2025-03-31T13:00:00+03:00"}`
	const body = "[" + receipt + "," + receipt + "," + shift + "]"
	path := cafe + "/imports/cafe"
	for _, b := range []string{"[" + receipt + "]", "[" + shift + "]", "[" + shift + "," + receipt + "]", strings.Replace(body, "13:00", "11:30", 1)} {
		if w := batch(r, path, "application/json", b); w.Code != 400 {
			t.Fatalf("invalid pair: %d %s", w.Code, w.Body)
		}
	}
	if w := batch(r, path+"/preview?date=2025-02-29", "application/json", body); w.Code != 400 {
		t.Fatalf("invalid date accepted: %d", w.Code)
	}
	w := batch(r, path+"/preview?date=2025-03-31", "application/json", body)
	for _, key := range []string{`"plan":{`, `"has_schedule":true`, `"recorded_receipts":1`, `"new_receipts":1`, `"new_shifts":1`, `"duplicates":1`, `"new_revenue_kopecks":25000`} {
		if w.Code != 200 || !strings.Contains(w.Body.String(), key) {
			t.Fatal(w.Code, w.Body)
		}
	}
	if n := len(readReport[[]any](t, r, cafe+"/imports")); n != 0 {
		t.Fatal("preview was saved")
	}
	actual := readReport[models.StaffingRecommendations](t, r, cafe+"/analytics/staffing-recommendations?date=2025-03-31")
	if actual.HasSchedule || actual.Hourly[12].RecordedReceipts != 0 {
		t.Fatal("preview affected actual shifts")
	}
	loadRows(t, r, path, body, 2, 1)
	loadRows(t, r, path, body, 0, 3)
	conflict := strings.ReplaceAll(strings.Replace(body, "13:00", "14:00", 1), `"a"`, `"new"`)
	for _, suffix := range []string{"/preview", ""} {
		w = batch(r, path+suffix, "application/json", conflict)
		if w.Code != 409 || !strings.Contains(w.Body.String(), "Смены. Запись 1") {
			t.Fatal(w.Code, w.Body)
		}
	}
	const url = "/analytics/pilot?date=2025-03-31"
	p := readReport[models.PilotReport](t, r, cafe+url)
	if len(p.Days) != 14 || p.Days[13].Hourly[12].Receipts != 1 || p.Days[13].CashierHours != 1 || p.Days[0].Date != "2025-03-18" {
		t.Fatal("partial save or wrong range")
	}
	if len(readReport[[]any](t, r, cafe+"/imports")) != 2 {
		t.Fatal("conflict logged")
	}
	if otherReport := readReport[models.PilotReport](t, r, other+url); otherReport.Days[13].Hourly[12].Receipts != 0 {
		t.Fatal("tenant leak")
	}
	loadRows(t, r, other+"/imports/cafe", body, 2, 1)
}

func TestPilotCountsByQueueEntryAndKeepsMissingValues(t *testing.T) {
	r, cafe, other := salesFixture(t)
	const events = `[
 {"receipt_id":"a","queued_at":"2025-03-31T09:59:50Z","started_at":"2025-03-31T10:00:10Z","finished_at":"2025-03-31T10:02:50Z"},
 {"receipt_id":"b","queued_at":"2025-03-31T12:15:00+03:00","started_at":"2025-03-31T12:15:00+03:00","finished_at":"2025-03-31T12:17:00+03:00"},
 {"receipt_id":"c","started_at":"2025-03-31T12:20:00+03:00","finished_at":"2025-03-31T12:21:00+03:00"}]`
	loadRows(t, r, cafe+"/imports/service", events, 3, 0)
	loadRows(t, r, other+"/imports/service", events[:1]+events[1:strings.Index(events, "},")+1]+"]", 1, 0)
	loadRows(t, r, cafe+"/imports/visitors", `[{"source_id":"in","external_id":"v","observed_at":"2025-03-31T12:01:00+03:00","visitors":0}]`, 1, 0)
	d := readReport[models.PilotReport](t, r, cafe+"/analytics/pilot?date=2025-03-31").Days[13]
	h := d.Hourly[12]
	if h.WaitSamples != 2 || h.MedianWait == nil || *h.MedianWait != 10 || h.Visitors == nil || *h.Visitors != 0 || d.Hourly[13].MedianWait != nil || d.Hourly[13].Visitors != nil {
		t.Fatalf("bad pilot statistics: %+v", h)
	}
}
