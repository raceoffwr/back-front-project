package handlers

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"slices"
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
	decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, 256<<10))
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
	if err := prepareReceiptItems(receipt.Items); err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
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
	date, ok := reportDate(w, r)
	if !ok {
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

func prepareReceiptItems(items []models.ReceiptItem) error {
	if len(items) > 100 {
		return errors.New("В чеке допускается до 100 разных позиций")
	}
	seen := make(map[string]bool, len(items))
	for _, item := range items {
		if strings.TrimSpace(item.ProductID) == "" || len(item.ProductID) > 128 || strings.ContainsRune(item.ProductID, 0) {
			return errors.New("У каждой позиции должен быть product_id длиной до 128 байт")
		}
		if strings.TrimSpace(item.Name) == "" || len(item.Name) > 256 || strings.ContainsRune(item.Name, 0) {
			return errors.New("У каждой позиции должно быть название длиной до 256 байт")
		}
		if item.Quantity <= 0 {
			return errors.New("Количество порций должно быть положительным целым числом")
		}
		if seen[item.ProductID] {
			return errors.New("Объедините позиции с одинаковым product_id в одну строку чека")
		}
		seen[item.ProductID] = true
	}
	// The same receipt can be retried with its lines in a different order.
	slices.SortFunc(items, func(a, b models.ReceiptItem) int { return strings.Compare(a.ProductID, b.ProductID) })
	return nil
}

func reportDate(w http.ResponseWriter, r *http.Request) (string, bool) {
	date := r.URL.Query().Get("date")
	if day, err := time.Parse(time.DateOnly, date); err != nil || day.Year() < 1 {
		http.Error(w, "Укажите существующую дату в формате YYYY-MM-DD", http.StatusBadRequest)
		return "", false
	}
	return date, true
}

func (h *SalesHandler) MenuPopularity(w http.ResponseWriter, r *http.Request) {
	if !validBusinessID(w, r) {
		return
	}
	date, ok := reportDate(w, r)
	if !ok {
		return
	}
	report, err := h.repo.MenuPopularity(r.Context(), r.PathValue("id"), date)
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
	case errors.Is(err, repository.ErrReceiptConflict), errors.Is(err, repository.ErrShiftConflict):
		http.Error(w, err.Error(), http.StatusConflict)
	default:
		http.Error(w, "Ошибка работы с базой данных", http.StatusInternalServerError)
	}
}
