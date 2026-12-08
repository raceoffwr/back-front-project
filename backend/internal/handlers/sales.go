package handlers

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strings"
	"time"

	"github.com/jackc/pgx/v5/pgtype"
	"github.com/raceoffwr/back-front-project/backend/internal/models"
	"github.com/raceoffwr/back-front-project/backend/internal/repository"
)

type SalesHandler struct {
	repo *repository.SalesRepository
}

func NewSalesHandler(repo *repository.SalesRepository) *SalesHandler {
	return &SalesHandler{repo: repo}
}

func validBusinessID(w http.ResponseWriter, r *http.Request) bool {
	var id pgtype.UUID
	value := r.PathValue("id")
	if err := id.Scan(value); err != nil || !strings.EqualFold(id.String(), value) {
		http.Error(w, "Некорректный UUID компании", http.StatusBadRequest)
		return false
	}
	return true
}

func (h *SalesHandler) RecordReceipt(w http.ResponseWriter, r *http.Request) {
	if !validBusinessID(w, r) {
		return
	}
	var receipt models.Receipt
	decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&receipt); err != nil || decoder.Decode(&struct{}{}) != io.EOF {
		http.Error(w, "Ожидается один JSON-объект чека с корректными полями", http.StatusBadRequest)
		return
	}
	if strings.TrimSpace(receipt.ExternalID) == "" || len(receipt.ExternalID) > 128 || strings.ContainsRune(receipt.ExternalID, 0) {
		http.Error(w, "external_id должен содержать идентификатор чека длиной до 128 байт", http.StatusBadRequest)
		return
	}
	receipt.SoldAt = receipt.SoldAt.UTC().Truncate(time.Microsecond)
	if receipt.SoldAt.IsZero() || receipt.SoldAt.Year() < 1 || receipt.SoldAt.Year() > 9999 || receipt.AmountKopecks <= 0 {
		http.Error(w, "Укажите sold_at в RFC 3339 и положительную сумму в копейках", http.StatusBadRequest)
		return
	}
	created, err := h.repo.RecordReceipt(r.Context(), r.PathValue("id"), receipt)
	if err != nil {
		writeSalesError(w, err)
		return
	}
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	if created {
		w.WriteHeader(http.StatusCreated)
	}
	json.NewEncoder(w).Encode(receipt)
}

func (h *SalesHandler) DailySales(w http.ResponseWriter, r *http.Request) {
	if !validBusinessID(w, r) {
		return
	}
	date := r.URL.Query().Get("date")
	if day, err := time.Parse(time.DateOnly, date); err != nil || day.Year() < 1 {
		http.Error(w, "Укажите существующую дату в формате YYYY-MM-DD", http.StatusBadRequest)
		return
	}
	report, err := h.repo.DailySales(r.Context(), r.PathValue("id"), date)
	if err != nil {
		writeSalesError(w, err)
		return
	}
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	json.NewEncoder(w).Encode(report)
}

func writeSalesError(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, repository.ErrBusinessNotFound):
		http.Error(w, err.Error(), http.StatusNotFound)
	case errors.Is(err, repository.ErrReceiptConflict):
		http.Error(w, err.Error(), http.StatusConflict)
	default:
		http.Error(w, "Ошибка работы с базой данных", http.StatusInternalServerError)
	}
}
