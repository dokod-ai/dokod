// Package sock sends requests to dokod.app over browser.sock.
package sock

import (
	"encoding/json"
	"strings"
	"time"
)

const (
	// MaxRequestBytes is the largest request that dokod.app accepts.
	MaxRequestBytes     = 8 * 1024 * 1024
	maxResponseBytes    = 4 * 1024 * 1024
	clientTimeoutMargin = 5 * time.Second
)

// Exit codes of the CLI.
const (
	ExitOK            = 0
	ExitError         = 1
	ExitInvalidArg    = 2
	ExitAppNotRunning = 3
	ExitTimeout       = 4
)

// Request is the POST /v1/rpc request envelope (no protocolVersion; additive evolution).
type Request struct {
	Method    string         `json:"method"`
	SpaceID   string         `json:"space_id,omitempty"`
	TabID     string         `json:"tab_id,omitempty"`
	TimeoutMS int64          `json:"timeout_ms,omitempty"`
	Params    map[string]any `json:"params"`
}

// Error is the structured error payload inside Response.
type Error struct {
	Code      string         `json:"code"`
	Message   string         `json:"message"`
	Retryable bool           `json:"retryable"`
	Uncertain bool           `json:"uncertain"`
	Details   map[string]any `json:"details,omitempty"`
}

// Response is the POST /v1/rpc response envelope. Unknown fields are ignored.
type Response struct {
	OK      bool            `json:"ok"`
	SpaceID string          `json:"space_id,omitempty"`
	TabID   string          `json:"tab_id,omitempty"`
	Data    json.RawMessage `json:"data,omitempty"`
	Error   *Error          `json:"error,omitempty"`
}

// isWriteMethod says whether a request may have changed something when its reply is missing.
func isWriteMethod(method string) bool {
	return !strings.HasSuffix(method, " list")
}

func errorCodeToExit(code string) int {
	switch code {
	case "DESKTOP_APP_NOT_RUNNING":
		return ExitAppNotRunning
	case "INVALID_ARGUMENT":
		return ExitInvalidArg
	case "TIMEOUT":
		return ExitTimeout
	default:
		return ExitError
	}
}
