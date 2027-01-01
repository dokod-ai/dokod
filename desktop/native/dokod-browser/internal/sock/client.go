package sock

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"sync"
	"syscall"
	"time"
)

// DefaultPath is where dokod.app of the user listens.
func DefaultPath(homeDir string) string {
	return filepath.Join(homeDir, "Library", "Application Support", "ai.dokod.mac", "browser.sock")
}

// checkSocketSecurity verifies via lstat that the parent directory and sockPath
// are owned by expectedUID with no group/other permissions (mode & 0077 == 0),
// and explicitly rejects symlinks.
func checkSocketSecurity(sockPath string, expectedUID uint32) (int, *Error) {
	parentDir := filepath.Dir(sockPath)
	pInfo, pErr := os.Lstat(parentDir)
	if pErr != nil {
		if os.IsNotExist(pErr) {
			return ExitAppNotRunning, &Error{
				Code:      "DESKTOP_APP_NOT_RUNNING",
				Message:   fmt.Sprintf("dokod-desktop is not running (missing directory %s); open dokod.app on your Mac.", parentDir),
				Retryable: false,
				Uncertain: false,
			}
		}
		return ExitInvalidArg, &Error{
			Code:    "INVALID_ARGUMENT",
			Message: fmt.Sprintf("cannot inspect browser.sock parent directory: %v", pErr),
		}
	}
	if pInfo.Mode()&os.ModeSymlink != 0 || !pInfo.IsDir() {
		return ExitInvalidArg, &Error{
			Code:    "INVALID_ARGUMENT",
			Message: fmt.Sprintf("invalid browser.sock parent directory at %s", parentDir),
		}
	}
	if pStat, ok := pInfo.Sys().(*syscall.Stat_t); !ok || pStat.Uid != expectedUID {
		return ExitInvalidArg, &Error{
			Code:    "INVALID_ARGUMENT",
			Message: fmt.Sprintf("browser.sock parent directory owner mismatch at %s", parentDir),
		}
	}
	if pInfo.Mode().Perm()&0o077 != 0 {
		return ExitInvalidArg, &Error{
			Code:    "INVALID_ARGUMENT",
			Message: fmt.Sprintf("browser.sock parent directory permissions %04o are too permissive (expected 0700)", pInfo.Mode().Perm()),
		}
	}

	info, err := os.Lstat(sockPath)
	if err != nil {
		if os.IsNotExist(err) {
			return ExitAppNotRunning, &Error{
				Code:      "DESKTOP_APP_NOT_RUNNING",
				Message:   fmt.Sprintf("dokod-desktop is not running (missing socket %s); open dokod.app on your Mac.", sockPath),
				Retryable: false,
				Uncertain: false,
			}
		}
		return ExitInvalidArg, &Error{
			Code:      "INVALID_ARGUMENT",
			Message:   fmt.Sprintf("cannot inspect browser.sock: %v", err),
			Retryable: false,
			Uncertain: false,
		}
	}

	if info.Mode()&os.ModeSymlink != 0 {
		return ExitInvalidArg, &Error{
			Code:      "INVALID_ARGUMENT",
			Message:   fmt.Sprintf("refusing symlink at %s", sockPath),
			Retryable: false,
			Uncertain: false,
		}
	}

	if info.Mode()&os.ModeSocket == 0 {
		return ExitInvalidArg, &Error{
			Code:      "INVALID_ARGUMENT",
			Message:   fmt.Sprintf("path %s is not a Unix socket", sockPath),
			Retryable: false,
			Uncertain: false,
		}
	}

	stat, ok := info.Sys().(*syscall.Stat_t)
	if !ok || stat.Uid != expectedUID {
		return ExitInvalidArg, &Error{
			Code:      "INVALID_ARGUMENT",
			Message:   fmt.Sprintf("browser.sock owner mismatch at %s", sockPath),
			Retryable: false,
			Uncertain: false,
		}
	}

	if info.Mode().Perm()&0o077 != 0 {
		return ExitInvalidArg, &Error{
			Code:      "INVALID_ARGUMENT",
			Message:   fmt.Sprintf("browser.sock permissions %04o are too permissive (expected 0600)", info.Mode().Perm()),
			Retryable: false,
			Uncertain: false,
		}
	}

	return ExitOK, nil
}

// Call sends one request and returns the reply with the exit code for it. A margin
// of 0 is the default time on top of the timeout for the reply to arrive.
func Call(ctx context.Context, sockPath string, expectedUID uint32, reqPayload Request, timeout, margin time.Duration) (Response, int) {
	if margin <= 0 {
		margin = clientTimeoutMargin
	}
	if code, rpcErr := checkSocketSecurity(sockPath, expectedUID); code != ExitOK {
		return Response{OK: false, Error: rpcErr}, code
	}

	bodyBytes, err := json.Marshal(reqPayload)
	if err != nil {
		return Response{OK: false, Error: &Error{
			Code:    "INVALID_ARGUMENT",
			Message: fmt.Sprintf("failed to encode RPC request: %v", err),
		}}, ExitInvalidArg
	}
	if len(bodyBytes) > MaxRequestBytes {
		return Response{OK: false, Error: &Error{
			Code:    "INVALID_ARGUMENT",
			Message: fmt.Sprintf("request body (%d bytes) exceeds 8 MiB limit", len(bodyBytes)),
		}}, ExitInvalidArg
	}

	var (
		connMu     sync.Mutex
		activeConn net.Conn
	)
	closeActiveConn := func() {
		connMu.Lock()
		c := activeConn
		activeConn = nil
		connMu.Unlock()
		if c != nil {
			_ = c.Close()
		}
	}

	// Ensure SIGINT/SIGTERM immediately closes the underlying UDS connection
	// so Electron detects disconnect and aborts in-flight CDP work.
	stopWatch := context.AfterFunc(ctx, closeActiveConn)
	defer stopWatch()
	defer closeActiveConn()

	clientTimeout := timeout + margin
	reqCtx, cancel := context.WithTimeout(ctx, clientTimeout)
	defer cancel()

	transport := &http.Transport{
		DisableKeepAlives: true,
		DialContext: func(dialCtx context.Context, _, _ string) (net.Conn, error) {
			var d net.Dialer
			c, dialErr := d.DialContext(dialCtx, "unix", sockPath)
			if dialErr != nil {
				return nil, dialErr
			}
			connMu.Lock()
			if ctx.Err() != nil {
				connMu.Unlock()
				_ = c.Close()
				return nil, ctx.Err()
			}
			activeConn = c
			connMu.Unlock()
			return c, nil
		},
	}
	defer transport.CloseIdleConnections()

	httpClient := &http.Client{
		Transport: transport,
		Timeout:   clientTimeout,
	}

	httpReq, err := http.NewRequestWithContext(reqCtx, http.MethodPost, "http://localhost/v1/rpc", bytes.NewReader(bodyBytes))
	if err != nil {
		return Response{OK: false, Error: &Error{
			Code:    "INVALID_ARGUMENT",
			Message: fmt.Sprintf("failed to build HTTP request: %v", err),
		}}, ExitInvalidArg
	}
	httpReq.Header.Set("Content-Type", "application/json")

	httpResp, err := httpClient.Do(httpReq)
	if err != nil {
		if ctx.Err() != nil {
			return Response{OK: false, Error: &Error{
				Code:      "CANCELLED",
				Message:   "request cancelled by signal",
				Uncertain: isWriteMethod(reqPayload.Method),
			}}, ExitError
		}
		if errors.Is(err, context.DeadlineExceeded) || os.IsTimeout(err) {
			return Response{OK: false, Error: &Error{
				Code:      "TIMEOUT",
				Message:   fmt.Sprintf("browser.sock request timed out after %s", clientTimeout),
				Retryable: false,
				Uncertain: isWriteMethod(reqPayload.Method),
			}}, ExitTimeout
		}
		if isDialNotRunning(err) {
			return Response{OK: false, Error: &Error{
				Code:    "DESKTOP_APP_NOT_RUNNING",
				Message: "dokod-desktop is not running (connection refused); open dokod.app on your Mac.",
			}}, ExitAppNotRunning
		}
		return Response{OK: false, Error: &Error{
			Code:      "UNAVAILABLE",
			Message:   fmt.Sprintf("browser.sock transport error: %v", err),
			Uncertain: isWriteMethod(reqPayload.Method),
		}}, ExitError
	}
	defer httpResp.Body.Close()

	respBytes, err := io.ReadAll(io.LimitReader(httpResp.Body, maxResponseBytes+1))
	if err != nil {
		if ctx.Err() != nil {
			return Response{OK: false, Error: &Error{
				Code:      "CANCELLED",
				Message:   "request cancelled by signal",
				Uncertain: isWriteMethod(reqPayload.Method),
			}}, ExitError
		}
		if errors.Is(err, context.DeadlineExceeded) || os.IsTimeout(err) {
			return Response{OK: false, Error: &Error{
				Code:      "TIMEOUT",
				Message:   fmt.Sprintf("browser.sock response timed out after %s", clientTimeout),
				Retryable: false,
				Uncertain: isWriteMethod(reqPayload.Method),
			}}, ExitTimeout
		}
		return Response{OK: false, Error: &Error{
			Code:      "UNAVAILABLE",
			Message:   fmt.Sprintf("failed reading browser.sock response: %v", err),
			Uncertain: isWriteMethod(reqPayload.Method),
		}}, ExitError
	}
	if len(respBytes) > maxResponseBytes {
		return Response{OK: false, Error: &Error{
			Code:    "RESPONSE_TOO_LARGE",
			Message: fmt.Sprintf("response body exceeds 4 MiB hard limit"),
		}}, ExitError
	}

	if httpResp.StatusCode != http.StatusOK {
		return Response{OK: false, Error: &Error{
			Code:    "PROTOCOL_ERROR",
			Message: fmt.Sprintf("unexpected HTTP status %d from browser.sock", httpResp.StatusCode),
		}}, ExitError
	}

	var rpcResp Response
	if err := json.Unmarshal(respBytes, &rpcResp); err != nil {
		return Response{OK: false, Error: &Error{
			Code:    "PROTOCOL_ERROR",
			Message: fmt.Sprintf("invalid JSON response from browser.sock: %v", err),
		}}, ExitError
	}

	if !rpcResp.OK {
		if rpcResp.Error == nil {
			rpcResp.Error = &Error{Code: "UNKNOWN_ERROR", Message: "request failed without error payload"}
		}
		return rpcResp, errorCodeToExit(rpcResp.Error.Code)
	}

	return rpcResp, ExitOK
}

func isDialNotRunning(err error) bool {
	return errors.Is(err, syscall.ECONNREFUSED) || errors.Is(err, syscall.ENOENT) || os.IsNotExist(err)
}
