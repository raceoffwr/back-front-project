package main

import (
	"encoding/json"
	"net/http"
	"os"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/raceoffwr/back-front-project/backend/internal/handlers"
	"github.com/raceoffwr/back-front-project/backend/internal/repository"
)

type Response struct {
	Status  string `json:"status"`
	Message string `json:"message"`
}

func newRouter(pool *pgxpool.Pool) *http.ServeMux {
	return authenticatedRouter(pool, nil)
}

func authenticatedRouter(pool *pgxpool.Pool, keys accessKeys) *http.ServeMux {
	businessRepo := repository.NewBusinessRepository(pool)
	businessHandler := handlers.NewBusinessHandler(businessRepo)

	mux := http.NewServeMux()

	mux.HandleFunc("GET /api/health", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		if err := pool.Ping(r.Context()); err != nil {
			w.WriteHeader(http.StatusInternalServerError)
			json.NewEncoder(w).Encode(Response{Status: "error", Message: "База данных недоступна"})
			return
		}

		w.WriteHeader(http.StatusOK)
		json.NewEncoder(w).Encode(Response{
			Status:  "ok",
			Message: "Crona Backend is running and Data Base is connected",
		})
	})

	auth := authService{keys: keys, db: pool, secure: os.Getenv("CRONA_ENV") == "production"}
	for _, method := range []string{"POST", "GET", "DELETE"} {
		mux.HandleFunc(method+" /api/session", auth.session)
	}
	register := func(pattern string, handler http.HandlerFunc) {
		mux.HandleFunc(pattern, auth.protect(handler))
	}
	register("POST /api/businesses", businessHandler.Create)

	register("GET /api/businesses", businessHandler.GetAll)

	salesHandler := handlers.NewSalesHandler(repository.NewSalesRepository(pool))
	register("POST /api/businesses/{id}/receipts", salesHandler.RecordReceipt)
	register("GET /api/businesses/{id}/analytics/daily", salesHandler.DailySales)
	register("GET /api/businesses/{id}/analytics/menu", salesHandler.MenuPopularity)
	register("POST /api/businesses/{id}/cashier-shifts", salesHandler.RecordCashierShift)
	register("GET /api/businesses/{id}/analytics/cashier-workload", salesHandler.CashierWorkload)
	register("GET /api/businesses/{id}/analytics/staffing-recommendations", salesHandler.StaffingRecommendations)
	register("POST /api/businesses/{id}/imports/{kind}", salesHandler.Import)
	register("POST /api/businesses/{id}/imports/{kind}/preview", salesHandler.PreviewImport)
	register("GET /api/businesses/{id}/imports", salesHandler.ImportHistory)
	register("GET /api/businesses/{id}/analytics/pilot", salesHandler.Pilot)
	register("GET /api/businesses/{id}/analytics/operations", salesHandler.Operations)
	register("GET /api/businesses/{id}/analytics/metrics", salesHandler.Metrics)
	register("GET /api/businesses/{id}/analytics/purchasing", salesHandler.Purchasing)
	return mux
}
