package repository

import (
	"math"

	"github.com/raceoffwr/back-front-project/backend/internal/models"
)

type demandSample struct {
	week     float64 // Relative calendar week. Missing weeks preserve their spacing.
	portions float64
}

// Fit a line with an unpenalized intercept and ridge penalty on the slope.
// Cap extrapolation to 150% of the training maximum even for distant dates.
func predict(history []demandSample, week float64, trend bool) float64 {
	var x, y, peak float64
	for _, p := range history {
		x += p.week
		y += p.portions
		peak = max(peak, p.portions)
	}
	x /= float64(len(history))
	y /= float64(len(history))
	if !trend {
		return y
	}
	var xy, xx float64
	for _, p := range history {
		xy += (p.week - x) * (p.portions - y)
		xx += (p.week - x) * (p.week - x)
	}
	return min(peak*1.5, max(0, y+(week-x)*xy/(xx+2)))
}

// At each validation step, only train on days before the held-out day.
// A tie goes to the simpler baseline. Inputs run from oldest to newest.
func forecast(samples []demandSample) models.ProductForecast {
	out := models.ProductForecast{Model: "mean"}
	useTrend := false
	if len(samples) >= 4 {
		var baselineErr, trendErr float64
		for i := 2; i < len(samples); i++ {
			test := samples[i]
			baselineErr += math.Abs(test.portions - predict(samples[:i], test.week, false))
			trendErr += math.Abs(test.portions - predict(samples[:i], test.week, true))
		}
		if trendErr < baselineErr {
			useTrend = true
			out.Model = "ridge_trend"
		}
		mae := min(trendErr, baselineErr) / float64(len(samples)-2)
		out.ValidationMAE = &mae
	}
	out.Portions = int64(math.Ceil(predict(samples, 0, useTrend)))
	return out
}
