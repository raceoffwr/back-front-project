//go:build js && wasm

// Browser-only entry point. The normal Go server uses main.go.
package main

import (
	"bytes"
	"context"
	"encoding/binary"
	"fmt"
	"io"
	"net"
	"net/http/httptest"
	"syscall/js"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
)

// pgx writes a startup packet, then length-prefixed PostgreSQL messages.
// Send complete batches to the tab's PGlite engine at each flush boundary.
func bridge(conn net.Conn) {
	defer conn.Close()
	defer func() {
		if e := recover(); e != nil {
			fmt.Println("Crona database worker:", e)
		}
	}()
	var packet bytes.Buffer
	for startup := true; ; startup = false {
		var header [5]byte
		offset := 1
		if startup {
			offset = 0
		}
		if _, err := io.ReadFull(conn, header[:offset+4]); err != nil {
			return
		}
		size := binary.BigEndian.Uint32(header[offset:])
		if size < 4 || size > 64<<20 {
			return
		}
		packet.Write(header[:offset+4])
		if _, err := io.CopyN(&packet, conn, int64(size)-4); err != nil {
			return
		}
		if !startup {
			switch header[0] {
			case 'X':
				return
			case 'Q', 'H', 'S', 'F':
			default:
				continue
			}
		}
		input := js.Global().Get("Uint8Array").New(packet.Len())
		js.CopyBytesToJS(input, packet.Bytes())
		packet.Reset()
		raw := js.Global().Call("cronaPostgres", input)
		response := make([]byte, raw.Length())
		js.CopyBytesToGo(response, raw)
		if len(response) > 0 {
			if _, err := conn.Write(response); err != nil {
				return
			}
		}
	}
}

func main() {
	cfg, err := pgxpool.ParseConfig("postgres://postgres@127.0.0.1/postgres?sslmode=disable")
	if err != nil {
		panic(err)
	}
	cfg.MaxConns = 1
	cfg.MaxConnLifetime = 0
	cfg.MaxConnIdleTime = 0
	cfg.ConnConfig.DialFunc = func(context.Context, string, string) (net.Conn, error) {
		client, server := net.Pipe()
		go bridge(server)
		return client, nil
	}
	// No external network or file I/O. Timeouts are handled by the worker.
	cfg.ConnConfig.ConnectTimeout = 20 * time.Second
	pool, err := pgxpool.NewWithConfig(context.Background(), cfg)
	if err != nil {
		panic(err)
	}
	router := newRouter(pool)
	dispatch := js.FuncOf(func(_ js.Value, args []js.Value) any {
		method, path, typ := args[0].String(), args[1].String(), args[2].String()
		body := make([]byte, args[3].Length())
		js.CopyBytesToGo(body, args[3])
		callback := args[4]
		go func() {
			req := httptest.NewRequest(method, path, bytes.NewReader(body))
			req.Header.Set("Content-Type", typ)
			w := httptest.NewRecorder()
			router.ServeHTTP(w, req)
			callback.Invoke(w.Code, w.Body.String())
		}()
		return nil
	})
	js.Global().Call("cronaReady", dispatch)
	select {}
}
