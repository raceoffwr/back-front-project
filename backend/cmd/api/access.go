package main

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"
)

// Key scopes are either a canonical business UUID or "*" for the administrator.
// Empty configuration is only permitted for a local development listener.
type accessKeys map[[32]byte]string

func parseKeys(raw string) (accessKeys, error) {
	if raw == "" {
		return nil, nil
	}
	var scopes map[string]string
	if err := json.Unmarshal([]byte(raw), &scopes); err != nil || len(scopes) == 0 {
		return nil, errors.New("CRONA_API_KEYS требует непустой JSON-объект")
	}
	keys := accessKeys{}
	for token, scope := range scopes {
		if len(token) < 32 || strings.IndexFunc(token, func(c rune) bool { return c < 33 || c > 126 }) >= 0 {
			return nil, errors.New("ключ API должен содержать минимум 32 печатных ASCII-символа без пробелов")
		}
		if scope != "*" {
			var id pgtype.UUID
			if err := id.Scan(scope); err != nil || !strings.EqualFold(id.String(), scope) {
				return nil, errors.New("область доступа ключа должна быть UUID компании или *")
			}
		}
		keys[sha256.Sum256([]byte(token))] = scope
	}
	return keys, nil
}

type authService struct {
	keys   accessKeys
	db     *pgxpool.Pool
	secure bool
}

type sessionInfo struct {
	Secured      bool   `json:"secured"`
	Admin        bool   `json:"admin"`
	BusinessID   string `json:"business_id,omitempty"`
	BusinessName string `json:"business_name,omitempty"`
}

const sessionLifetime = 8 * time.Hour

func (a authService) cookie(token string, age int) *http.Cookie {
	name := "crona_session"
	if a.secure {
		name = "__Host-crona_session"
	}
	return &http.Cookie{Name: name, Value: token, Path: "/", HttpOnly: true, Secure: a.secure, SameSite: http.SameSiteStrictMode, MaxAge: age}
}

func (a authService) bearer(r *http.Request) ([32]byte, string) {
	scheme, token, _ := strings.Cut(r.Header.Get("Authorization"), " ")
	if !strings.EqualFold(scheme, "Bearer") {
		return [32]byte{}, ""
	}
	digest := sha256.Sum256([]byte(token))
	return digest, a.keys[digest]
}

func (a authService) tokenHash(r *http.Request) []byte {
	cookie, err := r.Cookie(a.cookie("", 0).Name)
	if err != nil || len(cookie.Value) != 64 {
		return nil
	}
	sum := sha256.Sum256([]byte(cookie.Value))
	return sum[:]
}

func unauthorized(w http.ResponseWriter) {
	w.Header().Set("WWW-Authenticate", "Bearer")
	http.Error(w, "Войдите с действующим ключом доступа", http.StatusUnauthorized)
}

// Recheck the key and scope on every request. Revoking or reassigning a
// configured key also invalidates any sessions created from the old scope.
func (a authService) identity(w http.ResponseWriter, r *http.Request) string {
	if len(a.keys) == 0 {
		return "*"
	}
	if r.Header.Get("Authorization") != "" {
		_, scope := a.bearer(r)
		if scope == "" {
			unauthorized(w)
		}
		return scope
	}
	token := a.tokenHash(r)
	if token == nil {
		unauthorized(w)
		return ""
	}
	if r.Method != "GET" && r.Method != "HEAD" && r.Header.Get("X-Crona-Request") != "1" {
		http.Error(w, "Требуется заголовок X-Crona-Request", 403)
		return ""
	}
	var key []byte
	var scope string
	err := a.db.QueryRow(r.Context(), `SELECT api_key_hash,scope FROM web_sessions
  WHERE token_hash=$1 AND expires_at>now()`, token).Scan(&key, &scope)
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		http.Error(w, "Сервис доступа недоступен", 503)
		return ""
	}
	if len(key) != 32 || scope == "" || a.keys[[32]byte(key)] != scope {
		unauthorized(w)
		return ""
	}
	return scope
}

func (a authService) protect(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		scope := a.identity(w, r)
		if scope == "" {
			return
		}
		if scope != "*" && !strings.EqualFold(scope, r.PathValue("id")) {
			http.Error(w, "Нет доступа к этой компании или реестру", 403)
			return
		}
		next(w, r)
	}
}

func (a authService) session(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	if r.Method != "GET" && r.Method != "HEAD" && r.Header.Get("X-Crona-Request") != "1" {
		http.Error(w, "Требуется заголовок X-Crona-Request", 403)
		return
	}
	if r.Method == "DELETE" {
		if digest := a.tokenHash(r); digest != nil {
			if _, err := a.db.Exec(r.Context(), "DELETE FROM web_sessions WHERE token_hash=$1", digest); err != nil {
				http.Error(w, "Не удалось завершить сеанс", 503)
				return
			}
		}
		http.SetCookie(w, a.cookie("", -1))
		w.WriteHeader(http.StatusNoContent)
		return
	}
	var scope string
	var key [32]byte
	login := r.Method == "POST" && len(a.keys) > 0
	if login {
		key, scope = a.bearer(r)
		if scope == "" {
			unauthorized(w)
			return
		}
	} else {
		scope = a.identity(w, r)
		if scope == "" {
			return
		}
	}
	info := sessionInfo{Secured: len(a.keys) > 0, Admin: scope == "*"}
	if !info.Admin {
		err := a.db.QueryRow(r.Context(), "SELECT id::text,name FROM businesses WHERE id=$1", scope).Scan(&info.BusinessID, &info.BusinessName)
		if errors.Is(err, pgx.ErrNoRows) {
			unauthorized(w)
			return
		}
		if err != nil {
			http.Error(w, "Компания временно недоступна", 503)
			return
		}
	}
	if login {
		var raw [32]byte
		rand.Read(raw[:])
		token := hex.EncodeToString(raw[:])
		digest := sha256.Sum256([]byte(token))
		_, err := a.db.Exec(r.Context(), `
  WITH removed AS (DELETE FROM web_sessions WHERE expires_at<=now() OR token_hash=$1)
  INSERT INTO web_sessions(token_hash,api_key_hash,scope,expires_at)
  VALUES($2,$3,$4,now()+$5*interval '1 second')`, a.tokenHash(r), digest[:], key[:], scope, sessionLifetime.Seconds())
		if err != nil {
			http.Error(w, "Не удалось открыть сеанс", 503)
			return
		}
		http.SetCookie(w, a.cookie(token, int(sessionLifetime.Seconds())))
	}
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(info)
}
