package repository

import (
	"encoding/csv"
	"io"
	"math"
	"os"
	"slices"
	"testing"
	"time"
)

// Optional reproducible rolling evaluation. The external CSV is never loaded
// into an application database. Each item row represents one purchased unit.
func TestBakeryBacktest(t *testing.T) {
	path := os.Getenv("CRONA_BAKERY_CSV")
	if path == "" {
		t.Skip("set CRONA_BAKERY_CSV to BreadBasket_DMS.csv")
	}
	f, err := os.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	r := csv.NewReader(f)
	header, err := r.Read()
	if err != nil || !slices.Equal(header, []string{"Date", "Time", "Transaction", "Item"}) {
		t.Fatal("unexpected CSV header", err)
	}
	sales := map[time.Time]map[string]int{}
	checks := map[string]bool{}
	var dates []time.Time
	for {
		row, err := r.Read()
		if err == io.EOF {
			break
		}
		if err != nil {
			t.Fatal(err)
		}
		if row[3] == "NONE" {
			continue
		}
		day, err := time.Parse(time.DateOnly, row[0])
		if err != nil {
			t.Fatal(err)
		}
		if sales[day] == nil {
			dates = append(dates, day)
			sales[day] = map[string]int{}
		}
		sales[day][row[3]]++
		checks[row[2]] = true
	}
	slices.SortFunc(dates, time.Time.Compare)
	if len(dates) < 57 {
		t.Fatal("insufficient data")
	}
	type score struct{ absolute, excess, short float64 }
	scores := map[string]*score{"previous": {}, "current": {}, "mean": {}, "last_week": {}}
	days, actual := 0, 0
	for _, date := range dates {
		if date.Before(dates[0].AddDate(0, 0, 56)) {
			continue
		}
		days++
		products := map[string]bool{}
		var obs []time.Time
		for week := 8; week >= 1; week-- {
			d := date.AddDate(0, 0, -7*week)
			if sales[d] == nil {
				continue
			}
			obs = append(obs, d)
			for product := range sales[d] {
				products[product] = true
			}
		}
		if len(obs) < 2 {
			t.Fatal("insufficient history")
		}
		// Unseen products have zero forecast. Their sales still count as error.
		for product := range sales[date] {
			products[product] = true
		}
		for product := range products {
			var samples []demandSample
			for _, d := range obs {
				samples = append(samples, demandSample{d.Sub(date).Hours() / 168, float64(sales[d][product])})
			}
			var base, trend float64
			for i := 2; i < len(samples); i++ {
				base += math.Abs(samples[i].portions - predict(samples[:i], samples[i].week, false))
				trend += math.Abs(samples[i].portions - predict(samples[:i], samples[i].week, true))
			}
			actual += sales[date][product]
			for name, estimate := range map[string]float64{
				"previous":  math.Ceil(predict(samples, 0, len(obs) >= 4 && trend < base)),
				"mean":      math.Round(predict(samples, 0, false)),
				"last_week": samples[len(samples)-1].portions,
				"current":   float64(forecast(samples).Portions),
			} {
				delta := estimate - float64(sales[date][product])
				scores[name].absolute += math.Abs(delta)
				scores[name].excess += max(0, delta)
				scores[name].short += max(0, -delta)
			}
		}
	}
	t.Logf("%d receipts, %d days, %d evaluated days, %d actual item units", len(checks), len(dates), days, actual)
	for _, key := range []string{"previous", "current", "mean", "last_week"} {
		v := scores[key]
		t.Logf("%s WAPE %.2f%% · absolute %.0f · excess %.0f · short %.0f", key, 100*v.absolute/float64(actual), v.absolute, v.excess, v.short)
	}
	if scores["current"].absolute >= scores["previous"].absolute {
		t.Error("did not improve on previous model")
	}
}
