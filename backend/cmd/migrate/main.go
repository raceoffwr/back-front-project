package main

import (
	"context"
	"crypto/sha256"
	"errors"
	"flag"
	"fmt"
	"io/fs"
	"log"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/joho/godotenv"
	"github.com/raceoffwr/back-front-project/backend/internal/database"
	"github.com/raceoffwr/back-front-project/backend/migrations"
)

func main() {
	legacy := flag.Bool("adopt-v4", false, "База уже содержит применённые вручную миграции 000001–000004")
	flag.Parse()
	_ = godotenv.Load()
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
	defer cancel()
	pool, err := database.Connect(ctx)
	if err != nil {
		log.Fatal(err)
	}
	defer pool.Close()
	if err := migrate(ctx, pool, *legacy); err != nil {
		log.Fatal(err)
	}
	log.Print("Схема Crona обновлена")
}

func migrate(ctx context.Context, pool *pgxpool.Pool, legacy bool) error {
	files, err := fs.Glob(migrations.Files, "*.up.sql")
	if err != nil {
		return err
	}
	return pgx.BeginFunc(ctx, pool, func(tx pgx.Tx) error {
		// Serialize competing deploys, including creation of the ledger itself.
		if _, err := tx.Exec(ctx, "SELECT pg_advisory_xact_lock(2081436105)"); err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, `CREATE TABLE IF NOT EXISTS crona_migrations(
       filename text PRIMARY KEY, checksum text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())`); err != nil {
			return err
		}
		if legacy {
			var empty bool
			if err := tx.QueryRow(ctx, "SELECT NOT EXISTS(SELECT 1 FROM crona_migrations)").Scan(&empty); err != nil {
				return err
			}
			if !empty {
				return errors.New("схема уже зарегистрирована, уберите -adopt-v4")
			}
			// Check the legacy columns before trusting an operator's baseline.
			if _, err := tx.Exec(ctx, `
       SELECT id,name,created_at,updated_at FROM businesses LIMIT 0;
       SELECT business_id,external_id,sold_at,amount_kopecks,items FROM receipts LIMIT 0;
       SELECT business_id,cashier_id,starts_at,ends_at FROM cashier_shifts LIMIT 0`); err != nil {
				return fmt.Errorf("не найдена исходная схема 000004: %w", err)
			}
		}
		for _, name := range files {
			script, err := migrations.Files.ReadFile(name)
			if err != nil {
				return err
			}
			checksum := fmt.Sprintf("%x", sha256.Sum256(script))
			var previous string
			err = tx.QueryRow(ctx, "SELECT checksum FROM crona_migrations WHERE filename=$1", name).Scan(&previous)
			if err == nil {
				if previous != checksum {
					return fmt.Errorf("применённая миграция %s изменилась", name)
				}
				continue
			}
			if !errors.Is(err, pgx.ErrNoRows) {
				return err
			}
			if !legacy || name >= "000005_" {
				if _, err := tx.Exec(ctx, string(script)); err != nil {
					return fmt.Errorf("%s: %w", name, err)
				}
			}
			if _, err := tx.Exec(ctx, "INSERT INTO crona_migrations(filename,checksum) VALUES($1,$2)", name, checksum); err != nil {
				return err
			}
		}
		return nil
	})
}
