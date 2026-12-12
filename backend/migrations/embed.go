// Package migrations embeds the same scripts used for manual installation.
package migrations

import "embed"

//go:embed *.up.sql
var Files embed.FS
