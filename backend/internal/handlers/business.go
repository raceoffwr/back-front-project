package handlers

import (
	"encoding/json"
	"net/http"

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
	var business models.Business

	if err := json.NewDecoder(r.Body).Decode(&business); err != nil {
		http.Error(w, "Неверный формат JSON", http.StatusBadRequest)
		return
	}

	if business.Name == "" {
		http.Error(w, "Название компании обязательно", http.StatusBadRequest)
		return
	}

	if err := h.repo.Create(r.Context(), &business); err != nil {
		http.Error(w, "Ошибка сохранения в базу данных", http.StatusInternalServerError)
		return
	}

	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusCreated)
	json.NewEncoder(w).Encode(business)
}
