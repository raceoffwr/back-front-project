package handlers

import (
	"encoding/json"
	"io"
	"net/http"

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
	if err := prepareShift(&shift); err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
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
	serveReport(w, r, h.repo.CashierWorkload)
}

func (h *SalesHandler) StaffingRecommendations(w http.ResponseWriter, r *http.Request) {
	serveReport(w, r, h.repo.StaffingRecommendations)
}

func (h *SalesHandler) Pilot(w http.ResponseWriter, r *http.Request) {
	serveReport(w, r, h.repo.Pilot)
}
