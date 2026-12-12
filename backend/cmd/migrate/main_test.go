package main

import (
	"context"
	"fmt"
	"io/fs"
	"os"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/raceoffwr/back-front-project/backend/migrations"
)

// Keep the migration tests in disposable schemas, away from API fixtures.
func TestMigrationsWithPostgres(t *testing.T) {
	url := os.Getenv("TEST_DATABASE_URL")
	if url == "" {
		t.Skip("set TEST_DATABASE_URL to run the migration tests")
	}
	for _, legacy := range []bool{false, true} {
		t.Run(fmt.Sprintf("legacy=%v", legacy), func(t *testing.T) {
			ctx := t.Context()
			schema := fmt.Sprintf("crona_test_%d", time.Now().UnixNano())
			cfg, err := pgxpool.ParseConfig(url)
			if err != nil {
				t.Fatal(err)
			}
			cfg.ConnConfig.RuntimeParams["search_path"] = schema
			pool, err := pgxpool.NewWithConfig(ctx, cfg)
			if err != nil {
				t.Fatal(err)
			}
			defer pool.Close()
			ident := pgx.Identifier{schema}.Sanitize()
			if _, err := pool.Exec(ctx, "CREATE SCHEMA "+ident); err != nil {
				t.Fatal(err)
			}
			defer func() {
				if _, err := pool.Exec(context.Background(), "DROP SCHEMA "+ident+" CASCADE"); err != nil {
					t.Error(err)
				}
			}()
			if err := migrate(ctx, pool, true); err == nil {
				t.Fatal("adopted an empty schema as v4")
			}
			if legacy {
				files, err := fs.Glob(migrations.Files, "00000[1-4]_*.up.sql")
				if err != nil {
					t.Fatal(err)
				}
				for _, file := range files {
					body, err := migrations.Files.ReadFile(file)
					if err != nil {
						t.Fatal(err)
					}
					if _, err := pool.Exec(ctx, string(body)); err != nil {
						t.Fatal(err)
					}
				}
				if _, err := pool.Exec(ctx, `WITH b AS (INSERT INTO businesses(name) VALUES('legacy') RETURNING id)
          INSERT INTO receipts(business_id,external_id,sold_at,amount_kopecks)
          SELECT id,'example',now(),4200 FROM b`); err != nil {
					t.Fatal(err)
				}
			}
			if err := migrate(ctx, pool, legacy); err != nil {
				t.Fatal(err)
			}
			if err := migrate(ctx, pool, false); err != nil {
				t.Fatal(err)
			}
			if _, err := pool.Exec(ctx, "SELECT 1 FROM opening_stock LIMIT 0"); err != nil {
				t.Fatal(err)
			}
			if legacy {
				var amount int
				if err := pool.QueryRow(ctx, "SELECT amount_kopecks FROM receipts WHERE external_id='example'").Scan(&amount); err != nil || amount != 4200 {
					t.Fatal("lost original receipt", err)
				}
			}
			if _, err := pool.Exec(ctx, "UPDATE crona_migrations SET checksum='invalid' WHERE filename LIKE '000005%'"); err != nil {
				t.Fatal(err)
			}
			if err := migrate(ctx, pool, false); err == nil {
				t.Fatal("ignored checksum mismatch")
			}
		})
	}
}
