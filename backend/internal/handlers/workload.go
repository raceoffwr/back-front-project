package handlers

import (
	"encoding/json"
	"io"
	"net/http"
	"strings"
	"time"

	"github.com/raceoffwr/back-front-project/backend/internal/models"
)

func (h *SalesHandler) RecordCashierShift(w http.ResponseWriter, r *http.Request) {
	if !validBusinessID(w, r) {
		return
	}
	var shift models.CashierShift
	decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&shift); err != nil || decoder.Decode(&struct{}{}) != io.EOF {
		http.Error(w, "Ожидается JSON-объект смены с временем в RFC 3339", http.StatusBadRequest)
		return
	}
	shift.CashierID = strings.TrimSpace(shift.CashierID)
	if shift.CashierID == "" || len(shift.CashierID) > 128 || strings.ContainsRune(shift.CashierID, 0) {
		http.Error(w, "Укажите cashier_id длиной до 128 байт", http.StatusBadRequest)
		return
	}
	shift.StartsAt = shift.StartsAt.UTC().Truncate(time.Microsecond)
	shift.EndsAt = shift.EndsAt.UTC().Truncate(time.Microsecond)
	if shift.StartsAt.IsZero() || shift.StartsAt.Year() < 1 || shift.EndsAt.Year() > 9999 || !shift.EndsAt.After(shift.StartsAt) {
		http.Error(w, "Укажите начало и конец смены. Конец должен быть позже начала", http.StatusBadRequest)
		return
	}
	created, err := h.repo.RecordCashierShift(r.Context(), r.PathValue("id"), shift)
	if err != nil {
		writeSalesError(w, err)
		return
	}
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	if created {
		w.WriteHeader(http.StatusCreated)
	}
	json.NewEncoder(w).Encode(shift)
}

func (h *SalesHandler) CashierWorkload(w http.ResponseWriter, r *http.Request) {
	if !validBusinessID(w, r) {
		return
	}
	date, ok := reportDate(w, r)
	if !ok {
		return
	}
	report, err := h.repo.CashierWorkload(r.Context(), r.PathValue("id"), date)
	if err != nil {
		writeSalesError(w, err)
		return
	}
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	json.NewEncoder(w).Encode(report)
}

func (h *SalesHandler) StaffingRecommendations(w http.ResponseWriter, r *http.Request) {
	if !validBusinessID(w, r) {
		return
	}
	date, ok := reportDate(w, r)
	if !ok {
		return
	}
	report, err := h.repo.StaffingRecommendations(r.Context(), r.PathValue("id"), date)
	if err != nil {
		writeSalesError(w, err)
		return
	}
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	json.NewEncoder(w).Encode(report)
}
