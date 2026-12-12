package main

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"path"
	"strings"
	"sync/atomic"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
)

// Serve the Vite build on the API origin. No directory listing or source files.
func staticFiles(dir string) http.Handler {
	files := http.FileServer(http.Dir(dir))
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		p := r.URL.Path
		if p != "/" && p != "/crona-logo.png" && (!strings.HasPrefix(p, "/assets/") || path.Dir(p) != "/assets" || path.Ext(p) == "") {
			http.NotFound(w, r)
			return
		}
		if strings.HasPrefix(p, "/assets/") {
			w.Header().Set("Cache-Control", "public,max-age=31536000,immutable")
		} else {
			w.Header().Set("Cache-Control", "no-cache")
		}
		files.ServeHTTP(w, r)
	})
}

type responseStatus struct {
	http.ResponseWriter
	code int
}

func (s *responseStatus) WriteHeader(code int) {
	if s.code == 0 {
		s.code = code
		s.ResponseWriter.WriteHeader(code)
	}
}
func (s *responseStatus) Write(p []byte) (int, error) {
	if s.code == 0 {
		s.WriteHeader(200)
	}
	return s.ResponseWriter.Write(p)
}
func (s *responseStatus) Unwrap() http.ResponseWriter { return s.ResponseWriter }

func serviceHandler(mux *http.ServeMux, pool *pgxpool.Pool, keys accessKeys) http.Handler {
	log := slog.New(slog.NewJSONHandler(os.Stdout, nil))
	var requests, errors, overloaded atomic.Uint64
	slots := make(chan struct{}, 64)
	imports := make(chan struct{}, 4)
	auth := authService{keys: keys, db: pool, secure: os.Getenv("CRONA_ENV") == "production"}
	mux.HandleFunc("GET /api/metrics", auth.protect(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/plain; version=0.0.4")
		fmt.Fprintf(w, "crona_requests_total %d\ncrona_errors_total %d\ncrona_overloaded_total %d\ncrona_db_in_use %d\n", requests.Load(), errors.Load(), overloaded.Load(), pool.Stat().AcquiredConns())
	}))
	mux.HandleFunc("GET /api/ready", func(w http.ResponseWriter, r *http.Request) {
		ctx, cancel := context.WithTimeout(r.Context(), 2*time.Second)
		defer cancel()
		_, err := pool.Exec(ctx, `SELECT 1 FROM businesses,receipts,cashier_shifts,visitor_counts,service_events,
      recipes,opening_stock,metric_points,web_sessions,import_history LIMIT 0`)
		if err != nil {
			http.Error(w, "База данных не готова", 503)
			return
		}
		w.WriteHeader(204)
	})
	protected := http.NewCrossOriginProtection().Handler(mux)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Referrer-Policy", "no-referrer")
		w.Header().Set("Content-Security-Policy", "default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'; form-action 'self'")
		if !strings.HasPrefix(r.URL.Path, "/api/") {
			protected.ServeHTTP(w, r)
			return
		}
		requests.Add(1)
		var id [12]byte
		rand.Read(id[:])
		requestID := hex.EncodeToString(id[:])
		w.Header().Set("X-Request-ID", requestID)
		w.Header().Set("Cache-Control", "no-store")
		start := time.Now()
		recorder := &responseStatus{ResponseWriter: w}
		ctx, cancel := context.WithTimeout(r.Context(), 30*time.Second)
		defer cancel()
		r = r.WithContext(ctx)
		defer func() {
			if recorder.code >= 500 {
				errors.Add(1)
			}
			if r.URL.Path != "/api/ready" || recorder.code >= 400 {
				log.Info("request", "id", requestID, "route", r.Pattern, "status", recorder.code, "ms", time.Since(start).Milliseconds())
			}
		}()
		limit := slots
		if r.Method == "POST" && strings.Contains(r.URL.Path, "/imports/") {
			limit = imports
		}
		select {
		case limit <- struct{}{}:
			defer func() { <-limit }()
		default:
			overloaded.Add(1)
			w.Header().Set("Retry-After", "3")
			http.Error(recorder, "Повторите запрос позже", 429)
			return
		}
		protected.ServeHTTP(recorder, r)
	})
}
