package repository

import (
	"context"
	"errors"
	"fmt"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

type ImportConflict struct {
	Row int
}

func (e *ImportConflict) Error() string {
	return fmt.Sprintf("Запись %d: по этому ключу уже сохранены другие данные", e.Row)
}

// Only these server-owned identifiers can enter the SQL. Input values are parameters.
type importTable struct {
	table string
	keys  string
}

var importTables = map[string]importTable{
	"receipts":       {"receipts", "business_id, external_id"},
	"cashier-shifts": {"cashier_shifts", "business_id, cashier_id, starts_at"},
	"visitors":       {"visitor_counts", "business_id, source_id, external_id"},
	"service":        {"service_events", "business_id, receipt_id"},
	"stock":          {"opening_stock", "business_id, stock_date, ingredient_id"},
	"recipes":        {"recipes", "business_id, product_id, effective_on"},
	"metrics":        {"metric_points", "business_id, source_id, metric, observed_at"},
}

// Import writes the complete batch or rolls it back. The second statement sees
// the winner of any concurrent insert, including a retry of the same batch.
func (s *SalesRepository) Import(ctx context.Context, id, kind string, records any) (int64, error) {
	spec, ok := importTables[kind]
	if !ok {
		return 0, errors.New("unknown import type")
	}
	tx, err := s.db.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.ReadCommitted})
	if err != nil {
		return 0, err
	}
	defer tx.Rollback(context.Background())

	source := fmt.Sprintf(`
		WITH incoming AS (
			SELECT row_no, entry AS item
			FROM jsonb_array_elements($2::jsonb) WITH ORDINALITY AS j(data, row_no)
			CROSS JOIN LATERAL jsonb_populate_record(NULL::%s,
				'{"items":[]}'::jsonb || j.data || jsonb_build_object('business_id', $1::uuid)) entry
		) `, spec.table)
	insert := fmt.Sprintf(`
		INSERT INTO %[1]s
		SELECT (item).* FROM incoming
		ORDER BY %[2]s, row_no
		ON CONFLICT (%[2]s) DO NOTHING`, spec.table, spec.keys)
	result, err := tx.Exec(ctx, source+insert, id, records)
	if err != nil {
		var pgErr *pgconn.PgError
		if errors.As(err, &pgErr) && pgErr.Code == "23503" {
			return 0, ErrBusinessNotFound
		}
		return 0, err
	}
	check := fmt.Sprintf(`
		SELECT i.row_no FROM (SELECT row_no, (item).* FROM incoming) i LEFT JOIN %s stored USING (%s)
		WHERE (to_jsonb(i) - 'row_no') IS DISTINCT FROM to_jsonb(stored)
		ORDER BY i.row_no LIMIT 1`, spec.table, spec.keys)
	var row int
	err = tx.QueryRow(ctx, source+check, id, records).Scan(&row)
	if err == nil {
		return 0, &ImportConflict{Row: row}
	}
	if !errors.Is(err, pgx.ErrNoRows) {
		return 0, err
	}
	return result.RowsAffected(), tx.Commit(ctx)
}
