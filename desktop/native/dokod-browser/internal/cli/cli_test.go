package cli

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/dokod-ai/dokod/desktop/native/dokod-browser/internal/sock"
)

type goldenFile struct {
	Vectors []goldenVector `json:"vectors"`
}

type goldenVector struct {
	Name             string         `json:"name"`
	CLIArgs          []string       `json:"cli_args"`
	Stdin            string         `json:"stdin"`
	Request          map[string]any `json:"request"`
	Response         map[string]any `json:"response"`
	ExpectedExitCode int            `json:"expected_exit_code"`
}

func startMockBrowserSock(t *testing.T, handler http.HandlerFunc) string {
	t.Helper()
	// Keep path short for macOS/Linux 104-byte sun_path limit.
	dir, err := os.MkdirTemp("", "db-sock-")
	if err != nil {
		t.Fatalf("MkdirTemp: %v", err)
	}
	t.Cleanup(func() { _ = os.RemoveAll(dir) })

	sockPath := filepath.Join(dir, "browser.sock")
	ln, err := net.Listen("unix", sockPath)
	if err != nil {
		t.Fatalf("net.Listen unix: %v", err)
	}
	if err := os.Chmod(sockPath, 0o600); err != nil {
		_ = ln.Close()
		t.Fatalf("Chmod: %v", err)
	}

	srv := &http.Server{Handler: handler}
	go func() {
		_ = srv.Serve(ln)
	}()
	t.Cleanup(func() {
		_ = srv.Close()
		_ = ln.Close()
	})
	return sockPath
}

func testEnv(t *testing.T, sockPath string) Env {
	t.Helper()
	home := t.TempDir()
	return Env{
		homeDir:    home,
		cwd:        home,
		uid:        uint32(os.Geteuid()),
		sessionID:  "ps_test",
		socketPath: sockPath,
	}
}

func TestGoldenVectors(t *testing.T) {
	raw, err := os.ReadFile(filepath.Join("..", "..", "..", "..", "contract", "browser-sock", "golden-vectors.json"))
	if err != nil {
		t.Fatalf("read golden-vectors.json: %v", err)
	}
	var gf goldenFile
	if err := json.Unmarshal(raw, &gf); err != nil {
		t.Fatalf("parse golden-vectors.json: %v", err)
	}
	if len(gf.Vectors) == 0 {
		t.Fatal("expected non-empty golden vectors")
	}

	for _, vec := range gf.Vectors {
		if len(vec.CLIArgs) == 0 {
			continue // The CLI does not send this one.
		}
		t.Run(vec.Name, func(t *testing.T) {
			var capturedReq map[string]any
			var capturedMethod, capturedPath string

			sockPath := startMockBrowserSock(t, func(w http.ResponseWriter, r *http.Request) {
				capturedMethod = r.Method
				capturedPath = r.URL.Path
				body, _ := io.ReadAll(r.Body)
				_ = json.Unmarshal(body, &capturedReq)

				w.Header().Set("Content-Type", "application/json")
				w.WriteHeader(http.StatusOK)
				_ = json.NewEncoder(w).Encode(vec.Response)
			})

			env := testEnv(t, sockPath)
			env.sessionID, _ = vec.Request["space_id"].(string)
			var stdout, stderr bytes.Buffer
			code := Run(context.Background(), vec.CLIArgs, strings.NewReader(vec.Stdin), &stdout, &stderr, env)

			if code != vec.ExpectedExitCode {
				t.Fatalf("exit code = %d, want %d (stdout=%q stderr=%q)", code, vec.ExpectedExitCode, stdout.String(), stderr.String())
			}
			if capturedMethod != http.MethodPost || capturedPath != "/v1/rpc" {
				t.Fatalf("unexpected HTTP %s %s, want POST /v1/rpc", capturedMethod, capturedPath)
			}
			if _, hasProtoVer := capturedReq["protocolVersion"]; hasProtoVer {
				t.Fatalf("request must not include protocolVersion: %#v", capturedReq)
			}
			if !reflect.DeepEqual(capturedReq, vec.Request) {
				gotJSON, _ := json.Marshal(capturedReq)
				wantJSON, _ := json.Marshal(vec.Request)
				t.Fatalf("request mismatch:\n got: %s\nwant: %s", gotJSON, wantJSON)
			}
		})
	}
}

func TestSocketSecurityAndNotRunning(t *testing.T) {
	t.Run("missing socket returns exit 3 DESKTOP_APP_NOT_RUNNING", func(t *testing.T) {
		dir := t.TempDir()
		if err := os.Chmod(dir, 0o700); err != nil {
			t.Fatal(err)
		}
		env := testEnv(t, filepath.Join(dir, "missing.sock"))
		var stdout, stderr bytes.Buffer
		code := Run(context.Background(), []string{"--json", "tab", "list"}, strings.NewReader(""), &stdout, &stderr, env)
		if code != sock.ExitAppNotRunning {
			t.Fatalf("exit = %d, want %d", code, sock.ExitAppNotRunning)
		}
		if !strings.Contains(stdout.String(), "DESKTOP_APP_NOT_RUNNING") {
			t.Fatalf("expected DESKTOP_APP_NOT_RUNNING in %q", stdout.String())
		}
	})

	t.Run("ECONNREFUSED stale socket returns exit 3 DESKTOP_APP_NOT_RUNNING", func(t *testing.T) {
		dir, err := os.MkdirTemp("", "db-stale-")
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { _ = os.RemoveAll(dir) })

		sockPath := filepath.Join(dir, "browser.sock")
		ln, err := net.Listen("unix", sockPath)
		if err != nil {
			t.Fatal(err)
		}
		// Close the underlying fd without unlinking? On Go, ln.Close() unlinks the socket.
		// To simulate a stale socket file, dial a closed unixgram or create a socket via syscall.
		_ = ln.Close()
		fd, err := createStaleUnixSocket(sockPath)
		if err != nil {
			t.Skipf("cannot create stale unix socket on this OS: %v", err)
		}
		_ = os.Chmod(sockPath, 0o600)
		defer closeFD(fd)

		env := testEnv(t, sockPath)
		var stdout, stderr bytes.Buffer
		code := Run(context.Background(), []string{"--json", "tab", "list"}, strings.NewReader(""), &stdout, &stderr, env)
		if code != sock.ExitAppNotRunning {
			t.Fatalf("exit = %d, want %d (stdout=%q stderr=%q)", code, sock.ExitAppNotRunning, stdout.String(), stderr.String())
		}
		if !strings.Contains(stdout.String(), "DESKTOP_APP_NOT_RUNNING") {
			t.Fatalf("expected DESKTOP_APP_NOT_RUNNING, got %q", stdout.String())
		}
	})

	t.Run("symlink socket rejected with exit 2", func(t *testing.T) {
		realSock := startMockBrowserSock(t, func(w http.ResponseWriter, r *http.Request) {
			t.Fatal("must not connect through symlink")
		})
		linkPath := filepath.Join(t.TempDir(), "browser.sock")
		if err := os.Symlink(realSock, linkPath); err != nil {
			t.Fatal(err)
		}
		env := testEnv(t, linkPath)
		var stdout, stderr bytes.Buffer
		code := Run(context.Background(), []string{"tab", "list"}, strings.NewReader(""), &stdout, &stderr, env)
		if code != sock.ExitInvalidArg {
			t.Fatalf("exit = %d, want %d", code, sock.ExitInvalidArg)
		}
	})

	t.Run("permissive socket mode 0644 rejected with exit 2", func(t *testing.T) {
		sockPath := startMockBrowserSock(t, func(w http.ResponseWriter, r *http.Request) {
			t.Fatal("must not connect to 0644 socket")
		})
		if err := os.Chmod(sockPath, 0o644); err != nil {
			t.Fatal(err)
		}
		env := testEnv(t, sockPath)
		var stdout, stderr bytes.Buffer
		code := Run(context.Background(), []string{"tab", "list"}, strings.NewReader(""), &stdout, &stderr, env)
		if code != sock.ExitInvalidArg {
			t.Fatalf("exit = %d, want %d", code, sock.ExitInvalidArg)
		}
	})
}

func TestSpaceComesFromTheConversation(t *testing.T) {
	for _, tc := range []struct {
		name      string
		threadID  string
		sessionID string
		args      []string
		want      string // space_id sent to browser.sock; empty when the command is refused
		message   string
	}{
		{name: "thread", threadID: "th_1", sessionID: "ps_1", args: []string{"tab", "list"}, want: "th_1"},
		{name: "thread in another session", threadID: "th_1", sessionID: "ps_2", args: []string{"tab", "list"}, want: "th_1"},
		{name: "older AgentService", sessionID: "ps_1", args: []string{"tab", "list"}, want: "ps_1"},
		{name: "outside an Agent", args: []string{"tab", "list"}, message: threadIDEnv + " is not set"},
		{name: "path in thread", threadID: "../etc", sessionID: "ps_1", args: []string{"tab", "list"}, message: "invalid " + threadIDEnv},
		{name: "path in session", sessionID: "../etc", args: []string{"tab", "list"}, message: "invalid " + agentSessionIDEnv},
		{name: "long session", sessionID: strings.Repeat("a", 65), args: []string{"tab", "list"}, message: "invalid " + agentSessionIDEnv},
		{name: "no space flag", sessionID: "ps_1", args: []string{"--space", "ps_2", "tab", "list"}, message: `unknown command "--space"`},
	} {
		t.Run(tc.name, func(t *testing.T) {
			got := ""
			env := testEnv(t, startMockBrowserSock(t, func(w http.ResponseWriter, r *http.Request) {
				var req sock.Request
				_ = json.NewDecoder(r.Body).Decode(&req)
				got = req.SpaceID
				_, _ = w.Write([]byte(`{"ok":true,"data":{}}`))
			}))
			env.threadID, env.sessionID = tc.threadID, tc.sessionID
			wantCode := sock.ExitOK
			if tc.want == "" {
				wantCode = sock.ExitInvalidArg
			}
			var stdout, stderr bytes.Buffer
			code := Run(context.Background(), tc.args, strings.NewReader(""), &stdout, &stderr, env)
			if code != wantCode || got != tc.want || !strings.Contains(stderr.String(), tc.message) {
				t.Fatalf("exit = %d, space = %q, stderr = %q; want exit %d, space %q, message %q", code, got, stderr.String(), wantCode, tc.want, tc.message)
			}
		})
	}
	t.Setenv(threadIDEnv, "th_env")
	t.Setenv(agentSessionIDEnv, "ps_env")
	if got := DefaultEnv(); got.threadID != "th_env" || got.sessionID != "ps_env" {
		t.Fatalf("IDs from the environment = %q, %q", got.threadID, got.sessionID)
	}
}

func TestOutputPathGuardrails(t *testing.T) {
	sockPath := startMockBrowserSock(t, func(w http.ResponseWriter, r *http.Request) {
		var req sock.Request
		_ = json.NewDecoder(r.Body).Decode(&req)
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{
			"ok": true,
			"data": map[string]any{
				"file_path": req.Params["output"],
			},
		})
	})
	env := testEnv(t, sockPath)

	// Valid path inside $HOME
	if err := os.MkdirAll(filepath.Join(env.homeDir, "dokod"), 0o755); err != nil {
		t.Fatal(err)
	}
	var stdout, stderr bytes.Buffer
	code := Run(context.Background(), []string{"page", "record", "start", "--tab", "tab_1", "--output", "~/dokod/shot.mp4"}, strings.NewReader(""), &stdout, &stderr, env)
	if code != sock.ExitOK {
		t.Fatalf("valid --output failed: code=%d stderr=%q", code, stderr.String())
	}
	if !strings.HasPrefix(strings.TrimSpace(stdout.String()), "/") || strings.Contains(stdout.String(), "~") {
		t.Fatalf("expected expanded absolute path on stdout, got %q", stdout.String())
	}

	// Reject outside $HOME
	outside := filepath.Join(t.TempDir(), "escape.mp4")
	stdout.Reset()
	stderr.Reset()
	code = Run(context.Background(), []string{"page", "record", "start", "--tab", "tab_1", "--output", outside}, strings.NewReader(""), &stdout, &stderr, env)
	if code != sock.ExitInvalidArg {
		t.Fatalf("outside $HOME --output: exit = %d, want %d", code, sock.ExitInvalidArg)
	}

	// Reject top-level hidden directory $HOME/.*
	stdout.Reset()
	stderr.Reset()
	code = Run(context.Background(), []string{"page", "record", "start", "--tab", "tab_1", "--output", filepath.Join(env.homeDir, ".ssh", "leak.mp4")}, strings.NewReader(""), &stdout, &stderr, env)
	if code != sock.ExitInvalidArg {
		t.Fatalf("$HOME/.* --output: exit = %d, want %d", code, sock.ExitInvalidArg)
	}

	// Reject symlink pointing outside $HOME
	outsideDir := t.TempDir()
	symlinkInHome := filepath.Join(env.homeDir, "escape-link")
	if err := os.Symlink(outsideDir, symlinkInHome); err != nil {
		t.Fatal(err)
	}
	stdout.Reset()
	stderr.Reset()
	code = Run(context.Background(), []string{"page", "record", "start", "--tab", "tab_1", "--output", filepath.Join(symlinkInHome, "f.mp4")}, strings.NewReader(""), &stdout, &stderr, env)
	if code != sock.ExitInvalidArg || !strings.Contains(stderr.String(), "must be inside") {
		t.Fatalf("symlink escape --output: exit = %d, stderr=%q", code, stderr.String())
	}

	// Reject dangling symlink pointing outside $HOME or into $HOME/.*
	danglingOutside := filepath.Join(env.homeDir, "dangling-out")
	if err := os.Symlink(filepath.Join(outsideDir, "nonexistent"), danglingOutside); err != nil {
		t.Fatal(err)
	}
	stdout.Reset()
	stderr.Reset()
	code = Run(context.Background(), []string{"page", "record", "start", "--tab", "tab_1", "--output", filepath.Join(danglingOutside, "shot.mp4")}, strings.NewReader(""), &stdout, &stderr, env)
	if code != sock.ExitInvalidArg || !strings.Contains(stderr.String(), "must be inside") {
		t.Fatalf("dangling symlink outside $HOME: exit=%d stderr=%q", code, stderr.String())
	}

	danglingHidden := filepath.Join(env.homeDir, "dangling-hidden")
	if err := os.Symlink(filepath.Join(env.homeDir, ".ssh", "nonexistent"), danglingHidden); err != nil {
		t.Fatal(err)
	}
	stdout.Reset()
	stderr.Reset()
	code = Run(context.Background(), []string{"page", "record", "start", "--tab", "tab_1", "--output", filepath.Join(danglingHidden, "shot.mp4")}, strings.NewReader(""), &stdout, &stderr, env)
	if code != sock.ExitInvalidArg || !strings.Contains(stderr.String(), "hidden directory") {
		t.Fatalf("dangling symlink to $HOME/.*: exit=%d stderr=%q", code, stderr.String())
	}
}

func TestSignalCancellationClosesSocket(t *testing.T) {
	var serverSawDisconnect atomic.Bool
	requestStarted := make(chan struct{})

	sockPath := startMockBrowserSock(t, func(w http.ResponseWriter, r *http.Request) {
		_, _ = io.ReadAll(r.Body)
		close(requestStarted)
		<-r.Context().Done()
		serverSawDisconnect.Store(true)
	})

	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan int, 1)
	go func() {
		var stdout, stderr bytes.Buffer
		done <- Run(ctx, []string{"tab", "list"}, strings.NewReader(""), &stdout, &stderr, testEnv(t, sockPath))
	}()

	<-requestStarted
	cancel()

	select {
	case code := <-done:
		if code == sock.ExitOK {
			t.Fatalf("expected non-zero exit after cancellation, got %d", code)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("CLI did not abort promptly on context cancellation")
	}

	deadline := time.Now().Add(2 * time.Second)
	for !serverSawDisconnect.Load() && time.Now().Before(deadline) {
		time.Sleep(10 * time.Millisecond)
	}
	if !serverSawDisconnect.Load() {
		t.Fatal("server did not observe UDS disconnect after client cancellation")
	}
}

func TestResponseSizeCapAndStdinAndHelp(t *testing.T) {
	t.Run("4 MiB response body hard cap", func(t *testing.T) {
		sockPath := startMockBrowserSock(t, func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"ok":true,"data":{"blob":"`))
			_, _ = w.Write(bytes.Repeat([]byte("a"), 4*1024*1024+100))
			_, _ = w.Write([]byte(`"}}`))
		})
		var stdout, stderr bytes.Buffer
		code := Run(context.Background(), []string{"tab", "list"}, strings.NewReader(""), &stdout, &stderr, testEnv(t, sockPath))
		if code != sock.ExitError {
			t.Fatalf("expected exit %d for >4MiB response, got %d", sock.ExitError, code)
		}
		if !strings.Contains(stderr.String(), "4 MiB") {
			t.Fatalf("expected 4 MiB error message, got %q", stderr.String())
		}
	})

	t.Run("skills and --help exit 0", func(t *testing.T) {
		for _, arg := range []string{"skills", "--help"} {
			var stdout, stderr bytes.Buffer
			code := Run(context.Background(), []string{arg}, strings.NewReader(""), &stdout, &stderr, DefaultEnv())
			if code != sock.ExitOK || !strings.Contains(stdout.String(), "Rules for Agents:") {
				t.Fatalf("%s failed: code=%d out=%q", arg, code, stdout.String())
			}
		}
	})

	t.Run("timeout bounds, global flags after subcommand, and uncertain presentation", func(t *testing.T) {
		sockPath := startMockBrowserSock(t, func(w http.ResponseWriter, r *http.Request) {
			var req sock.Request
			_ = json.NewDecoder(r.Body).Decode(&req)
			w.Header().Set("Content-Type", "application/json")
			if req.Method == "script run" {
				_ = json.NewEncoder(w).Encode(map[string]any{
					"ok": false,
					"error": map[string]any{
						"code":      "TIMEOUT",
						"message":   "timed out",
						"retryable": true,
						"uncertain": true,
					},
				})
				return
			}
			_ = json.NewEncoder(w).Encode(map[string]any{
				"ok": true,
				"data": map[string]any{
					"timeout_ms": req.TimeoutMS,
					"space_id":   req.SpaceID,
				},
			})
		})
		env := testEnv(t, sockPath)

		var stdout, stderr bytes.Buffer
		if code := Run(context.Background(), []string{"--timeout", "500ms", "tab", "list"}, strings.NewReader(""), &stdout, &stderr, env); code != sock.ExitInvalidArg {
			t.Fatalf("500ms timeout: got %d, want %d", code, sock.ExitInvalidArg)
		}
		if code := Run(context.Background(), []string{"--timeout", "181s", "tab", "list"}, strings.NewReader(""), &stdout, &stderr, env); code != sock.ExitInvalidArg {
			t.Fatalf("181s timeout: got %d, want %d", code, sock.ExitInvalidArg)
		}

		stdout.Reset()
		stderr.Reset()
		if code := Run(context.Background(), []string{"--timeout", "15s", "--json", "tab", "list"}, strings.NewReader(""), &stdout, &stderr, env); code != sock.ExitOK {
			t.Fatalf("global flags before subcommand failed: code=%d stderr=%q", code, stderr.String())
		}
		if !strings.Contains(stdout.String(), `"timeout_ms":15000`) || !strings.Contains(stdout.String(), `"space_id":"ps_test"`) {
			t.Fatalf("unexpected stdout: %q", stdout.String())
		}

		stdout.Reset()
		stderr.Reset()
		if code := Run(context.Background(), []string{"script", "run", "--tab", "tab_1"}, strings.NewReader("return 1"), &stdout, &stderr, env); code != sock.ExitTimeout {
			t.Fatalf("expected exit %d, got %d", sock.ExitTimeout, code)
		}
		if !strings.Contains(stderr.String(), "uncertain=true") {
			t.Fatalf("expected uncertain=true in stderr, got %q", stderr.String())
		}
	})

	t.Run("interleaved flags, -- separator, --file ~/, and body read timeout", func(t *testing.T) {
		var lastReq sock.Request
		sockPath := startMockBrowserSock(t, func(w http.ResponseWriter, r *http.Request) {
			lastReq = sock.Request{}
			_ = json.NewDecoder(r.Body).Decode(&lastReq)
			w.Header().Set("Content-Type", "application/json")
			if lastReq.Method == "proxy list" {
				// Stall during body read after 200 OK header.
				w.WriteHeader(http.StatusOK)
				_, _ = w.Write([]byte(`{"ok":true`))
				if f, ok := w.(http.Flusher); ok {
					f.Flush()
				}
				<-r.Context().Done()
				return
			}
			_ = json.NewEncoder(w).Encode(map[string]any{"ok": true, "data": map[string]any{}})
		})
		env := testEnv(t, sockPath)
		env.timeoutMargin = 50 * time.Millisecond
		script := filepath.Join(env.homeDir, "-s.js")
		if err := os.WriteFile(script, []byte("return 2"), 0o600); err != nil {
			t.Fatal(err)
		}

		var stdout, stderr bytes.Buffer
		// A flag after the path, and a path that starts with a dash after --.
		for _, args := range [][]string{
			{"script", "run", script, "--tab", "tab_1", "--include-snapshot", "--file", "doc=~/dokod/doc.pdf"},
			{"script", "run", "--tab", "tab_1", "--include-snapshot", "--file", "doc=~/dokod/doc.pdf", "--", "-s.js"},
		} {
			stderr.Reset()
			code := Run(context.Background(), args, strings.NewReader(""), &stdout, &stderr, env)
			files, _ := json.Marshal(lastReq.Params["files"])
			if code != sock.ExitOK || lastReq.Params["script"] != "return 2" || lastReq.Params["include_snapshot"] != true ||
				!strings.Contains(string(files), filepath.Join(env.homeDir, "dokod", "doc.pdf")) {
				t.Fatalf("%q: code=%d params=%+v stderr=%q", args, code, lastReq.Params, stderr.String())
			}
		}
		// A stalled reply is a TIMEOUT, which is certain for a command that only reads.
		stdout.Reset()
		if code := Run(context.Background(), []string{"--timeout", "1s", "--json", "proxy", "list", "--tab", "tab_1"}, strings.NewReader(""), &stdout, &stderr, env); code != sock.ExitTimeout {
			t.Fatalf("body read timeout: got %d, want %d (stdout=%q)", code, sock.ExitTimeout, stdout.String())
		}
		if !strings.Contains(stdout.String(), `"code":"TIMEOUT"`) || !strings.Contains(stdout.String(), `"uncertain":false`) {
			t.Fatalf("expected TIMEOUT uncertain=false for proxy list, got %q", stdout.String())
		}
	})
}
