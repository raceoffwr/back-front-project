package repository

import (
	"context"
	"errors"
	"fmt"
	"time"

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

type ImportResult struct {
	New            int64
	RevenueKopecks *int64
}

// Preview and save use the same unique constraints and conflict checks. Only
// a real import can append to the history and commit the transaction.
func (s *SalesRepository) Import(ctx context.Context, id, kind string, records any, received int, preview bool) (*ImportResult, error) {
	spec, ok := importTables[kind]
	if !ok {
		return nil, errors.New("unknown import type")
	}
	tx, err := s.db.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.ReadCommitted})
	if err != nil {
		return nil, err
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
	result := &ImportResult{}
	if preview && kind == "receipts" {
		// RETURNING excludes both database duplicates and repeats within this file.
		var revenue int64
		err = tx.QueryRow(ctx, source+", added AS ("+insert+` RETURNING amount_kopecks)
			SELECT count(*), coalesce(sum(amount_kopecks),0) FROM added`, id, records).Scan(&result.New, &revenue)
		result.RevenueKopecks = &revenue
	} else {
		var tag pgconn.CommandTag
		tag, err = tx.Exec(ctx, source+insert, id, records)
		result.New = tag.RowsAffected()
	}
	if err != nil {
		var pgErr *pgconn.PgError
		if errors.As(err, &pgErr) && pgErr.Code == "23503" {
			return nil, ErrBusinessNotFound
		}
		return nil, err
	}
	check := fmt.Sprintf(`
		SELECT i.row_no FROM (SELECT row_no, (item).* FROM incoming) i LEFT JOIN %s stored USING (%s)
		WHERE (to_jsonb(i) - 'row_no') IS DISTINCT FROM to_jsonb(stored)
		ORDER BY i.row_no LIMIT 1`, spec.table, spec.keys)
	var row int
	err = tx.QueryRow(ctx, source+check, id, records).Scan(&row)
	if err == nil {
		return nil, &ImportConflict{Row: row}
	}
	if !errors.Is(err, pgx.ErrNoRows) {
		return nil, err
	}
	if preview {
		return result, tx.Rollback(ctx)
	}
	_, err = tx.Exec(ctx, `INSERT INTO import_history(business_id,kind,received,inserted)
 VALUES ($1,$2,$3,$4)`, id, kind, received, result.New)
	if err != nil {
		return nil, err
	}
	return result, tx.Commit(ctx)
}

type ImportEntry struct {
	ImportedAt time.Time `json:"imported_at"`
	Kind       string    `json:"kind"`
	Received   int       `json:"received"`
	Inserted   int       `json:"inserted"`
}

func (s *SalesRepository) ImportHistory(ctx context.Context, id string) ([]ImportEntry, error) {
	var entries []ImportEntry
	err := s.db.QueryRow(ctx, `
  SELECT COALESCE((SELECT jsonb_agg(recent) FROM (
     SELECT imported_at,kind,received,inserted FROM import_history WHERE business_id=$1
     ORDER BY imported_at DESC,id DESC LIMIT 50
  ) recent),'[]'::jsonb) FROM businesses WHERE id=$1`, id).Scan(&entries)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, ErrBusinessNotFound
	}
	return entries, err
}
