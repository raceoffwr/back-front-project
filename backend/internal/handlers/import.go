package handlers

import (
	"bytes"
	"encoding/csv"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"mime"
	"net/http"
	"slices"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/raceoffwr/back-front-project/backend/internal/models"
	"github.com/raceoffwr/back-front-project/backend/internal/repository"
)

func validText(s string, maxBytes int) bool {
	return strings.TrimSpace(s) != "" && len(s) <= maxBytes && !strings.ContainsRune(s, 0)
}

func normalizeTime(t *time.Time) bool {
	*t = t.UTC().Truncate(time.Microsecond)
	return !t.IsZero() && t.Year() >= 1 && t.Year() <= 9999
}

func validDay(s string) bool {
	day, err := time.Parse(time.DateOnly, s)
	return err == nil && day.Year() >= 1
}

func prepareShift(shift *models.CashierShift) error {
	shift.CashierID = strings.TrimSpace(shift.CashierID)
	if !validText(shift.CashierID, 128) || !normalizeTime(&shift.StartsAt) ||
		!normalizeTime(&shift.EndsAt) || !shift.EndsAt.After(shift.StartsAt) {
		return errors.New("Укажите cashier_id и корректный интервал смены")
	}
	return nil
}

func prepareVisitors(v *models.VisitorCount) error {
	if !validText(v.SourceID, 128) || !validText(v.ExternalID, 128) || !normalizeTime(&v.ObservedAt) ||
		v.Visitors == nil || *v.Visitors < 0 {
		return errors.New("Нужны source_id, external_id, время и неотрицательное число посетителей")
	}
	return nil
}

func prepareService(v *models.ServiceEvent) error {
	if !validText(v.ReceiptID, 128) || !normalizeTime(&v.StartedAt) || !normalizeTime(&v.FinishedAt) ||
		!v.FinishedAt.After(v.StartedAt) {
		return errors.New("Укажите receipt_id и корректный интервал обслуживания")
	}
	if v.QueuedAt != nil && (!normalizeTime(v.QueuedAt) || v.QueuedAt.After(v.StartedAt)) {
		return errors.New("Время начала ожидания позже начала обслуживания или некорректно")
	}
	return nil
}

func prepareMetric(v *models.MetricPoint) error {
	if !validText(v.SourceID, 128) || !validText(v.Metric, 128) || !validText(v.Unit, 32) ||
		!normalizeTime(&v.ObservedAt) || v.Value == nil || *v.Value < -1e15 || *v.Value > 1e15 {
		return errors.New("Проверьте источник, показатель, единицы, время и значение (до 10¹⁵ по модулю)")
	}
	return nil
}

func validUnit(s string) bool { return s == "g" || s == "ml" || s == "pcs" }

func prepareStock(v *models.Stock) error {
	if !validText(v.IngredientID, 128) || !validText(v.Name, 256) || !validDay(v.Date) || !validUnit(v.Unit) ||
		v.OnHand == nil || *v.OnHand < 0 || v.Reserve < 0 || v.PackSize <= 0 || (v.PackPrice != nil && *v.PackPrice < 0) {
		return errors.New("Проверьте остаток, дату, единицу, размер упаковки, резерв и цену")
	}
	return nil
}

func prepareRecipe(v *models.Recipe) error {
	if !validText(v.ProductID, 128) || !validDay(v.EffectiveOn) || len(v.Ingredients) == 0 || len(v.Ingredients) > 100 {
		return errors.New("Укажите product_id, дату действия и от 1 до 100 ингредиентов")
	}
	slices.SortFunc(v.Ingredients, func(a, b models.Ingredient) int { return strings.Compare(a.IngredientID, b.IngredientID) })
	for i, ingredient := range v.Ingredients {
		if !validText(ingredient.IngredientID, 128) || !validUnit(ingredient.Unit) || ingredient.Quantity <= 0 ||
			(i > 0 && ingredient.IngredientID == v.Ingredients[i-1].IngredientID) {
			return errors.New("Для каждого ингредиента нужны уникальный код, единица и положительный расход на порцию")
		}
	}
	return nil
}

const maxImportRows = 5000

func decodeRows[T any](rows []json.RawMessage, prepare func(*T) error) (any, error) {
	records := make([]T, len(rows))
	for i, raw := range rows {
		decoder := json.NewDecoder(bytes.NewReader(raw))
		decoder.DisallowUnknownFields()
		if err := decoder.Decode(&records[i]); err != nil {
			return nil, fmt.Errorf("Запись %d: %w", i+1, err)
		}
		if err := prepare(&records[i]); err != nil {
			return nil, fmt.Errorf("Запись %d: %w", i+1, err)
		}
	}
	return records, nil
}

func importRecords(kind string, rows []json.RawMessage) (any, error) {
	switch kind {
	case "receipts":
		return decodeRows(rows, prepareReceipt)
	case "cashier-shifts":
		return decodeRows(rows, prepareShift)
	case "visitors":
		return decodeRows(rows, prepareVisitors)
	case "service":
		return decodeRows(rows, prepareService)
	case "metrics":
		return decodeRows(rows, prepareMetric)
	case "stock":
		return decodeRows(rows, prepareStock)
	case "recipes":
		return decodeRows(rows, prepareRecipe)
	default:
		return nil, errors.New("Неизвестный тип импорта")
	}
}

// Stop at the row limit even if the request contains millions of tiny JSON values.
func jsonRows(data []byte) ([]json.RawMessage, error) {
	decoder := json.NewDecoder(bytes.NewReader(data))
	token, err := decoder.Token()
	if err != nil || token != json.Delim('[') {
		return nil, errors.New("Ожидается массив JSON")
	}
	var rows []json.RawMessage
	for decoder.More() {
		if len(rows) >= maxImportRows {
			return nil, errors.New("В загрузке больше 5000 записей")
		}
		var row json.RawMessage
		if err := decoder.Decode(&row); err != nil {
			return nil, fmt.Errorf("Запись %d: некорректный JSON", len(rows)+1)
		}
		rows = append(rows, row)
	}
	if end, err := decoder.Token(); err != nil || end != json.Delim(']') || decoder.Decode(&struct{}{}) != io.EOF {
		return nil, errors.New("Ожидается один массив JSON")
	}
	return rows, nil
}

func csvRows(data []byte) ([]json.RawMessage, error) {
	reader := csv.NewReader(bytes.NewReader(data))
	header, err := reader.Read()
	if err != nil || len(header) > 32 {
		return nil, errors.New("Проверьте заголовок CSV")
	}
	seen := map[string]bool{}
	for i, name := range header {
		name = strings.TrimSpace(name)
		if name == "" || len(name) > 64 || seen[strings.ToLower(name)] {
			return nil, errors.New("Пустое или повторное имя столбца CSV")
		}
		header[i] = name
		seen[strings.ToLower(name)] = true
	}
	var rows []json.RawMessage
	for {
		fields, err := reader.Read()
		if errors.Is(err, io.EOF) {
			return rows, nil
		}
		if err != nil {
			return nil, fmt.Errorf("Запись %d: повреждённая строка CSV", len(rows)+1)
		}
		if len(rows) >= maxImportRows {
			return nil, errors.New("В загрузке больше 5000 записей")
		}
		row := make(map[string]any, len(fields))
		for i, field := range fields {
			key := header[i]
			switch key {
			case "amount_kopecks", "visitors", "on_hand", "reserve", "pack_size", "pack_price_kopecks", "value", "items", "ingredients":
				if field != "" {
					row[key] = json.RawMessage(field)
				} else {
					row[key] = nil
				}
			case "queued_at":
				if field != "" {
					row[key] = field
				}
			default:
				row[key] = field
			}
		}
		raw, err := json.Marshal(row)
		if err != nil {
			return nil, fmt.Errorf("Запись %d: проверьте числа и JSON в полях CSV", len(rows)+1)
		}
		rows = append(rows, raw)
	}
}

func (h *SalesHandler) Import(w http.ResponseWriter, r *http.Request) {
	if !validBusinessID(w, r) {
		return
	}
	content, _, err := mime.ParseMediaType(r.Header.Get("Content-Type"))
	if err != nil || (content != "application/json" && content != "text/csv") {
		http.Error(w, "Ожидается application/json или text/csv", http.StatusUnsupportedMediaType)
		return
	}
	raw, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 8<<20))
	if err != nil {
		http.Error(w, "Ошибка загрузки. Лимит файла 8 МиБ", http.StatusRequestEntityTooLarge)
		return
	}
	raw = bytes.TrimPrefix(raw, []byte("\xef\xbb\xbf"))
	if !utf8.Valid(raw) {
		http.Error(w, "Нужна кодировка UTF-8", 400)
		return
	}
	var rows []json.RawMessage
	if content == "text/csv" {
		rows, err = csvRows(raw)
	} else {
		rows, err = jsonRows(raw)
	}
	if err != nil {
		http.Error(w, err.Error(), 400)
		return
	}
	if len(rows) < 1 || len(rows) > maxImportRows {
		http.Error(w, "Ожидается от 1 до 5000 записей", 400)
		return
	}
	kind := r.PathValue("kind")
	records, err := importRecords(kind, rows)
	if err != nil {
		http.Error(w, err.Error(), 400)
		return
	}
	added, err := h.repo.Import(r.Context(), r.PathValue("id"), kind, records, len(rows))
	var conflict *repository.ImportConflict
	if errors.As(err, &conflict) {
		http.Error(w, err.Error(), 409)
		return
	}
	if err != nil {
		writeSalesError(w, err)
		return
	}
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	json.NewEncoder(w).Encode(map[string]int64{"inserted": added, "duplicates": int64(len(rows)) - added})
}

func (h *SalesHandler) ImportHistory(w http.ResponseWriter, r *http.Request) {
	if !validBusinessID(w, r) {
		return
	}
	entries, err := h.repo.ImportHistory(r.Context(), r.PathValue("id"))
	if err != nil {
		writeSalesError(w, err)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(entries)
}
