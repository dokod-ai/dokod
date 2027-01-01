//go:build darwin && arm64

package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net"
	"net/http/httputil"
	"os"
	"strings"
	"syscall"
	"testing"
	"testing/synctest"
	"time"

	"github.com/Code-Hex/vz/v3"
)

func captureVMLog(t *testing.T) *bytes.Buffer {
	t.Helper()
	var out bytes.Buffer
	old := slog.Default()
	slog.SetDefault(slog.New(slog.NewJSONHandler(&out, nil)))
	t.Cleanup(func() { slog.SetDefault(old) })
	return &out
}

func TestGuestControlDiagnostics(t *testing.T) {
	for _, tc := range []struct{ name, data, reason string }{
		{"EOF", "", "eof"}, {"partial", `{"type":"secret`, "truncated"}, {"badJSON", "secret", "invalid_json"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			out := captureVMLog(t)
			host, guest := net.Pipe()
			defer host.Close()
			go func() {
				defer guest.Close()
				io.WriteString(guest, tc.data)
			}()
			err := (&guestMonitor{}).session(t.Context(), host, make(chan struct{}))
			if err == nil || tc.name == "EOF" && !errors.Is(err, io.EOF) {
				t.Fatal(err)
			}
			var entry map[string]any
			if json.Unmarshal(out.Bytes(), &entry) != nil || entry["stage"] != "control_read" || entry["reason"] != tc.reason || entry["duration_ms"] == nil || strings.Contains(out.String(), "secret") {
				t.Fatal(out.String())
			}
		})
	}
}

func TestGuestControlWriteTimeout(t *testing.T) {
	for _, stage := range []string{"shutdown_write", "activity_write"} {
		t.Run(stage, func(t *testing.T) {
			out := captureVMLog(t)
			synctest.Test(t, func(t *testing.T) {
				host, guest := net.Pipe()
				defer guest.Close()
				defer host.Close()
				// Guest stays connected but never reads a frame.
				var err error
				if stage == "shutdown_write" {
					err = shutdownGuest(host, make(chan struct{}), func() (bool, error) { return false, nil })
					if err == nil {
						t.Fatal("shutdown succeeded without a stop event")
					}
					return
				}
				err = (&guestMonitor{}).session(t.Context(), host, make(chan struct{}))
				if !errors.Is(err, os.ErrDeadlineExceeded) {
					t.Fatal(err)
				}
			})
			var record map[string]any
			if json.NewDecoder(out).Decode(&record) != nil || record["stage"] != stage || record["reason"] != "timeout" || record["duration_ms"] != float64(2000) {
				t.Fatal(out.String())
			}
		})
	}
}

func TestVMStopAndUnavailableDiagnostics(t *testing.T) {
	out := captureVMLog(t)
	vmFailure("clone", &os.PathError{Op: "clonefile", Path: "/Users/secret", Err: syscall.ENOSPC})
	vmFailure("start", &vz.NSError{Domain: "VZErrorDomain", Code: 17, UserInfo: "secret"})
	h := &host{ctx: t.Context(), state: "STATE_STOPPED", launch: func(ctx context.Context, ready func(*httputil.ReverseProxy)) error {
		return errors.New("secret")
	}}
	if post(h, agentService+"StartLogin").Code != 503 || post(h, agentService+"ReadLogin").Code != 503 {
		t.Fatal("unexpected RPC status")
	}
	if strings.Contains(out.String(), "secret") {
		t.Fatal("disclosed private diagnostics")
	}
	for _, field := range []string{`"errno":28`, `"native_code":17`, `"cause":"failure"`, `"method":"ReadLogin"`, `"state":"STATE_FAILED"`} {
		if !strings.Contains(out.String(), field) {
			t.Fatal(out.String())
		}
	}
}

func TestVMIdleStopDiagnostics(t *testing.T) {
	out := captureVMLog(t)
	h := &host{ctx: t.Context(), state: "STATE_STOPPED", launch: func(ctx context.Context, ready func(*httputil.ReverseProxy)) error {
		ready(proxy("secret", nil))
		<-ctx.Done()
		return nil
	}}
	if !h.start(t.Context()) {
		t.Fatal("start")
	}
	now := time.Now()
	for i := 0; i <= int(idleWindow/activityInterval); i++ {
		h.activity(now.Add(time.Duration(i)*activityInterval), false)
	}
	h.stop()
	for _, field := range []string{`"msg":"vm.starting"`, `"msg":"vm.ready"`, `"cause":"idle"`} {
		if !strings.Contains(out.String(), field) {
			t.Fatal(out.String())
		}
	}
}
