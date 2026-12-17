package handlers

import (
	"encoding/json"
	"io"
	"net/http"
	"strings"
	"unicode/utf8"

	"github.com/raceoffwr/back-front-project/backend/internal/models"
	"github.com/raceoffwr/back-front-project/backend/internal/repository"
)

type BusinessHandler struct {
	repo repository.BusinessRepository
}

func NewBusinessHandler(repo repository.BusinessRepository) *BusinessHandler {
	return &BusinessHandler{repo: repo}
}

func (h *BusinessHandler) Create(w http.ResponseWriter, r *http.Request) {
	var input struct {
		Name string `json:"name"`
	}
	decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&input); err != nil || decoder.Decode(&struct{}{}) != io.EOF {
		http.Error(w, "Неверный формат JSON", http.StatusBadRequest)
		return
	}

	business := models.Business{Name: strings.TrimSpace(input.Name)}
	if strings.IndexFunc(business.Name, func(r rune) bool { return r < 32 || r == 127 }) >= 0 {
		http.Error(w, "Уберите управляющие символы из названия компании", http.StatusBadRequest)
		return
	}
	if !validText(business.Name, 1020) || utf8.RuneCountInString(business.Name) > 255 {
		http.Error(w, "Укажите название компании до 255 символов", http.StatusBadRequest)
		return
	}

	if err := h.repo.Create(r.Context(), &business); err != nil {
		http.Error(w, "Ошибка сохранения в базу данных", http.StatusInternalServerError)
		return
	}

	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(http.StatusCreated)
	json.NewEncoder(w).Encode(business)
}

func (h *BusinessHandler) GetAll(w http.ResponseWriter, r *http.Request) {
	businesses, err := h.repo.GetAll(r.Context())
	if err != nil {
		http.Error(w, "Ошибка получения данных из базы", http.StatusInternalServerError)
		return
	}

	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(http.StatusOK)
	json.NewEncoder(w).Encode(businesses)
}
