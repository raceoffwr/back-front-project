package handlers

import (
	"context"
	"encoding/json"
	"net/http"
	"strconv"

	"github.com/raceoffwr/back-front-project/backend/internal/models"
)

func serveReport[T any](w http.ResponseWriter, r *http.Request, read func(context.Context, string, string) (T, error)) {
	if !validBusinessID(w, r) {
		return
	}
	date, ok := reportDate(w, r)
	if !ok {
		return
	}
	report, err := read(r.Context(), r.PathValue("id"), date)
	if err != nil {
		writeSalesError(w, err)
		return
	}
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	json.NewEncoder(w).Encode(report)
}

func (h *SalesHandler) Operations(w http.ResponseWriter, r *http.Request) {
	target := 180
	if q := r.URL.Query(); q.Has("service_target_seconds") {
		n, err := strconv.Atoi(q.Get("service_target_seconds"))
		if err != nil || n < 1 || n > 86400 {
			http.Error(w, "Укажите service_target_seconds от 1 до 86400", 400)
			return
		}
		target = n
	}
	serveReport(w, r, func(ctx context.Context, id, date string) (models.Operations, error) {
		return h.repo.Operations(ctx, id, date, target)
	})
}

func (h *SalesHandler) Metrics(w http.ResponseWriter, r *http.Request) {
	serveReport(w, r, h.repo.Metrics)
}

func (h *SalesHandler) Purchasing(w http.ResponseWriter, r *http.Request) {
	serveReport(w, r, h.repo.Purchasing)
}
