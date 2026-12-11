package main

import (
	"context"
	"encoding/json"
	"fmt"
	"log"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/joho/godotenv"
	"github.com/raceoffwr/back-front-project/backend/internal/database"
	"github.com/raceoffwr/back-front-project/backend/internal/handlers"
	"github.com/raceoffwr/back-front-project/backend/internal/repository"
)

type Response struct {
	Status  string `json:"status"`
	Message string `json:"message"`
}

func main() {
	if err := godotenv.Load(); err != nil {
		log.Println("Файл .env не найден, используем системные переменные")
	}

	ctx := context.Background()

	pool, err := database.Connect(ctx)
	if err != nil {
		log.Fatalf("Ошибка подключения к БД: %v", err)
	}
	defer pool.Close()
	log.Println("Успешно подключились к PostgreSQL!")

	port := os.Getenv("APP_PORT")
	if port == "" {
		port = "8080"
	}

	srv := &http.Server{
		Addr:         ":" + port,
		Handler:      newRouter(pool),
		ReadTimeout:  10 * time.Second,
		WriteTimeout: 10 * time.Second,
		IdleTimeout:  60 * time.Second,
	}

	go func() {
		log.Printf("Сервер запущен на порту :%s", port)
		if err := srv.ListenAndServe(); err != nil && err != http.ErrServerClosed {
			log.Fatalf("Ошибка запуска сервера: %v", err)
		}
	}()

	quit := make(chan os.Signal, 1)
	signal.Notify(quit, syscall.SIGINT, syscall.SIGTERM)
	<-quit

	log.Println("Завершение работы сервера...")

	shutdownCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()

	if err := srv.Shutdown(shutdownCtx); err != nil {
		log.Fatalf("Ошибка принудительного завершения: %v", err)
	}

	log.Println("Сервер успешно остановлен")
	_ = fmt.Sprintf
}

func newRouter(pool *pgxpool.Pool) *http.ServeMux {
	businessRepo := repository.NewBusinessRepository(pool)
	businessHandler := handlers.NewBusinessHandler(businessRepo)

	mux := http.NewServeMux()

	mux.HandleFunc("GET /api/health", func(w http.ResponseWriter, r *http.Request) {
		if err := pool.Ping(r.Context()); err != nil {
			w.WriteHeader(http.StatusInternalServerError)
			json.NewEncoder(w).Encode(Response{Status: "error", Message: "База данных недоступна"})
			return
		}

		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusOK)
		json.NewEncoder(w).Encode(Response{
			Status:  "ok",
			Message: "Crona Backend is running and Data Base is connected",
		})
	})

	mux.HandleFunc("POST /api/businesses", businessHandler.Create)

	mux.HandleFunc("GET /api/businesses", businessHandler.GetAll)

	salesHandler := handlers.NewSalesHandler(repository.NewSalesRepository(pool))
	mux.HandleFunc("POST /api/businesses/{id}/receipts", salesHandler.RecordReceipt)
	mux.HandleFunc("GET /api/businesses/{id}/analytics/daily", salesHandler.DailySales)
	mux.HandleFunc("GET /api/businesses/{id}/analytics/menu", salesHandler.MenuPopularity)
	mux.HandleFunc("POST /api/businesses/{id}/cashier-shifts", salesHandler.RecordCashierShift)
	mux.HandleFunc("GET /api/businesses/{id}/analytics/cashier-workload", salesHandler.CashierWorkload)
	mux.HandleFunc("GET /api/businesses/{id}/analytics/staffing-recommendations", salesHandler.StaffingRecommendations)
	return mux
}
