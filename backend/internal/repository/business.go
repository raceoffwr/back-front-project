package repository

import (
	"context"
	"fmt"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/raceoffwr/back-front-project/backend/internal/models"
)

type BusinessRepository interface {
	Create(ctx context.Context, business *models.Business) error
	GetAll(ctx context.Context) ([]models.Business, error)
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

func (r *businessRepository) GetAll(ctx context.Context) ([]models.Business, error) {
	query := `SELECT id, name, created_at, updated_at FROM businesses ORDER BY created_at DESC`

	rows, err := r.db.Query(ctx, query)
	if err != nil {
		return nil, fmt.Errorf("не удалось получить список компаний: %w", err)
	}
	defer rows.Close()

	businesses := []models.Business{}

	for rows.Next() {
		var b models.Business
		if err := rows.Scan(&b.ID, &b.Name, &b.CreatedAt, &b.UpdatedAt); err != nil {
			return nil, fmt.Errorf("ошибка чтения строки: %w", err)
		}
		businesses = append(businesses, b)
	}

	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("ошибка при переборе строк: %w", err)
	}

	return businesses, nil
}
