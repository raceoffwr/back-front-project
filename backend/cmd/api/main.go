//go:build !js

package main

import (
	"context"
	"log"
	"net"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"syscall"
	"time"

	"github.com/joho/godotenv"
	"github.com/raceoffwr/back-front-project/backend/internal/database"
)

func main() {
	if err := godotenv.Load(); err != nil {
		log.Println("Файл .env не найден, используем системные переменные")
	}

	rawKeys := os.Getenv("CRONA_API_KEYS")
	if file := os.Getenv("CRONA_API_KEYS_FILE"); file != "" {
		if rawKeys != "" {
			log.Fatal("Настройте только один источник ключей")
		}
		data, err := os.ReadFile(file)
		if err != nil || len(data) == 0 {
			log.Fatal("Не удалось прочитать файл ключей")
		}
		rawKeys = string(data)
	}
	keys, err := parseKeys(rawKeys)
	if err != nil {
		log.Fatal(err)
	}
	host := os.Getenv("APP_HOST")
	if host == "" {
		host = "127.0.0.1"
	}
	if mode := os.Getenv("CRONA_ENV"); mode != "" && mode != "development" && mode != "production" {
		log.Fatal("Неизвестный CRONA_ENV")
	}
	if len(keys) == 0 && (!net.ParseIP(host).IsLoopback() || os.Getenv("CRONA_ENV") == "production") {
		log.Fatal("Для внешнего доступа настройте CRONA_API_KEYS")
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

	mux := authenticatedRouter(pool, keys)
	if static := os.Getenv("CRONA_STATIC"); static != "" {
		if info, err := os.Stat(filepath.Join(static, "index.html")); err != nil || !info.Mode().IsRegular() {
			log.Fatal("Не найдена сборка интерфейса CRONA_STATIC")
		}
		mux.Handle("GET /", staticFiles(static))
	}
	srv := &http.Server{
		Addr:              net.JoinHostPort(host, port),
		Handler:           serviceHandler(mux, pool, keys),
		ReadHeaderTimeout: 5 * time.Second,
		MaxHeaderBytes:    32768,
		ReadTimeout:       30 * time.Second,
		WriteTimeout:      45 * time.Second,
		IdleTimeout:       60 * time.Second,
	}

	go func() {
		log.Printf("Сервер запущен на %s", srv.Addr)
		if err := srv.ListenAndServe(); err != nil && err != http.ErrServerClosed {
			log.Fatalf("Ошибка запуска сервера: %v", err)
		}
	}()

	quit := make(chan os.Signal, 1)
	signal.Notify(quit, syscall.SIGINT, syscall.SIGTERM)
	<-quit

	log.Println("Завершение работы сервера...")

	shutdownCtx, cancel := context.WithTimeout(context.Background(), 35*time.Second)
	defer cancel()

	if err := srv.Shutdown(shutdownCtx); err != nil {
		log.Fatalf("Ошибка принудительного завершения: %v", err)
	}

	log.Println("Сервер успешно остановлен")
}
