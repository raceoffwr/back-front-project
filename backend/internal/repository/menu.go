package repository

import (
	"context"
	"errors"

	"github.com/jackc/pgx/v5"
	"github.com/raceoffwr/back-front-project/backend/internal/models"
)

func (s *SalesRepository) MenuPopularity(ctx context.Context, businessID, date string) (models.MenuPopularity, error) {
	report := models.MenuPopularity{Date: date, Timezone: "Europe/Moscow"}
	err := s.db.QueryRow(ctx, `
		WITH day_receipts AS (
			SELECT items, sold_at, external_id FROM receipts
			WHERE business_id = $1
			  AND sold_at >= ($2::date::timestamp AT TIME ZONE $3)
			  AND sold_at < (($2::date + 1)::timestamp AT TIME ZONE $3)
		), ranked AS (
			SELECT item.product_id,
			       (array_agg(item.name ORDER BY r.sold_at DESC, r.external_id DESC))[1] AS name,
			       SUM(item.quantity) AS units_sold,
			       COUNT(*) AS receipt_count
			FROM day_receipts r
			CROSS JOIN LATERAL jsonb_to_recordset(r.items)
				AS item(product_id text, name text, quantity integer)
			GROUP BY item.product_id
			ORDER BY units_sold DESC, item.product_id
			LIMIT 10
		)
		SELECT (SELECT COUNT(*) FROM day_receipts),
		       (SELECT COUNT(*) FROM day_receipts WHERE items <> '[]'::jsonb),
		       COALESCE((SELECT jsonb_agg(ranked ORDER BY units_sold DESC, product_id) FROM ranked), '[]'::jsonb)
		FROM businesses WHERE id = $1`, businessID, date, report.Timezone).
		Scan(&report.ReceiptCount, &report.ReceiptsWithItems, &report.Dishes)
	if errors.Is(err, pgx.ErrNoRows) {
		return report, ErrBusinessNotFound
	}
	return report, err
}
