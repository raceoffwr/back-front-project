package main

import (
	"crypto/sha256"
	"encoding/json"
	"errors"
	"net/http"
	"strings"

	"github.com/jackc/pgx/v5/pgtype"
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

func (keys accessKeys) protect(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		if len(keys) > 0 {
			scheme, token, _ := strings.Cut(r.Header.Get("Authorization"), " ")
			scope, found := keys[sha256.Sum256([]byte(token))]
			if !strings.EqualFold(scheme, "Bearer") || !found {
				w.Header().Set("WWW-Authenticate", "Bearer")
				http.Error(w, "Нужен действующий ключ API", http.StatusUnauthorized)
				return
			}
			// ServeMux assigns the path variable before this middleware runs.
			// The global registry has no id, so only administrators have access.
			if scope != "*" && !strings.EqualFold(scope, r.PathValue("id")) {
				http.Error(w, "Нет доступа к этой компании или реестру", http.StatusForbidden)
				return
			}
		}
		next(w, r)
	}
}
