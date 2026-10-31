package repository

import (
	"context"
	"fmt"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/raceoffwr/back-front-project/backend/internal/models"
)

type BusinessRepository interface {
	Create(ctx context.Context, business *models.Business) error
}

type businessRepository struct {
	db *pgxpool.Pool
}

func NewBusinessRepository(db *pgxpool.Pool) BusinessRepository {
	return &businessRepository{db: db}
}

func (r *businessRepository) Create(ctx context.Context, business *models.Business) error {
	query := `
		INSERT INTO businesses (name) 
		VALUES ($1) 
		RETURNING id, created_at, updated_at
	`

	err := r.db.QueryRow(ctx, query, business.Name).Scan(
		&business.ID,
		&business.CreatedAt,
		&business.UpdatedAt,
	)
	if err != nil {
		return fmt.Errorf("не удалось создать компанию: %w", err)
	}

	return nil
}
