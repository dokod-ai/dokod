package cli

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"strings"
	"testing"

	"github.com/dokod-ai/dokod/desktop/native/dokod-browser/internal/sock"
)

// result is what one command line did. request is empty when it sent none.
type result struct {
	code           int
	request        string
	stdout, stderr string
}

// runner runs command lines against a dokod.app that always gives the same reply.
func runner(t *testing.T, reply string) func(args ...string) result {
	t.Helper()
	var request string
	env := testEnv(t, startMockBrowserSock(t, func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		request = string(body)
		_, _ = io.WriteString(w, reply)
	}))
	return func(args ...string) result {
		request = ""
		var stdout, stderr bytes.Buffer
		code := Run(context.Background(), args, strings.NewReader("return 1"), &stdout, &stderr, env)
		return result{code, request, stdout.String(), stderr.String()}
	}
}

func TestTabRequests(t *testing.T) {
	run := runner(t, `{"ok":true,"data":{}}`)
	for _, tc := range []struct{ args, method, tab, params string }{
		{"tab new --ephemeral", "tab new", "", `{"ephemeral":true}`},
		{"tab new", "tab new", "", `{}`},
		{"tab new --proxy-id p1 https://a.test", "tab new", "", `{"proxy_id":"p1","url":"https://a.test"}`},
		{"tab new https://a.test --proxy-id p1 --proxy-domains a.test,*.b.test", "tab new", "", `{"proxy_domains":["a.test","*.b.test"],"proxy_id":"p1","url":"https://a.test"}`},
		{"proxy list --tab t1", "proxy list", "t1", `{}`},
		{"proxy write set --tab t1 --domains a.test,*.b.test --proxy-id p1", "proxy write", "t1", `{"action":"set","domains":["a.test","*.b.test"],"proxy_id":"p1"}`},
		{"proxy write remove --tab t1 --domains a.test", "proxy write", "t1", `{"action":"remove","domains":["a.test"]}`},
		{"tab close tab_1", "tab close", "tab_1", `{}`},
		{"--tab tab_1 tab close", "tab close", "tab_1", `{}`},
		{"tab close --owned", "tab close", "", `{"owned":true}`},
		{"tab claim tab_1", "tab claim", "tab_1", `{}`},
		{"--tab tab_1 tab claim", "tab claim", "tab_1", `{}`},
		{"tab release tab_1", "tab release", "tab_1", `{}`},
		{"--tab tab_1 tab release", "tab release", "tab_1", `{}`},
		{"tab release --all", "tab release", "", `{"all":true}`},
		{"tab handoff --reason login --tab tab_1", "tab handoff", "tab_1", `{"reason":"login"}`},
		{"--tab=tab_1 proxy list --tab=tab_1", "proxy list", "tab_1", `{}`},
		{"page record start --tab tab_1", "page record", "tab_1", `{"action":"start"}`},
		{"page record start --tab tab_1 --fps 5", "page record", "tab_1", `{"action":"start","fps":5}`},
		{"page record --tab tab_1 stop", "page record", "tab_1", `{"action":"stop"}`},
		{"--tab tab_1 script run -", "script run", "tab_1", `{"script":"return 1","timeout_ms":60000}`},
		{"script run --include-snapshot --tab tab_1", "script run", "tab_1", `{"include_snapshot":true,"script":"return 1","timeout_ms":60000}`},
	} {
		got := run(strings.Fields(tc.args)...)
		var req sock.Request
		_ = json.Unmarshal([]byte(got.request), &req)
		params, _ := json.Marshal(req.Params)
		if got.code != sock.ExitOK || req.Method != tc.method || req.TabID != tc.tab || string(params) != tc.params {
			t.Errorf("%s = %+v", tc.args, got)
		}
	}
}

func TestRemovedCommandsAreUnknown(t *testing.T) {
	run := runner(t, `{"ok":true,"data":{}}`)
	for _, name := range strings.Fields("status open claim close release handoff snapshot screenshot run-script navigate click " +
		"type eval wait-for console network export resize dialog cookie download route") {
		if got := run(name); got.code != sock.ExitInvalidArg || got.request != "" || !strings.Contains(got.stderr, "--help") {
			t.Errorf("%s = %+v", name, got)
		}
	}
	for _, args := range [][]string{{"page", "snapshot", "--tab", "a"}, {"page", "screenshot", "--tab", "a"}} {
		if got := run(args...); got.code != sock.ExitInvalidArg || got.request != "" || !strings.Contains(got.stderr, "unknown page subcommand") {
			t.Errorf("%s = %+v", args, got)
		}
	}
	if got := run("--page", "tab_1", "proxy", "list"); got.code != sock.ExitInvalidArg || got.request != "" {
		t.Errorf("--page = %+v", got)
	}
}

func TestRefusedTabArguments(t *testing.T) {
	run := runner(t, `{"ok":true,"data":{}}`)
	for _, tc := range []struct {
		args []string
		want string
	}{
		{[]string{"tab", "close", "a", "b"}, "usage: dokod-browser tab close [tab_id] [--owned]"},
		{[]string{"tab", "release", ""}, "tab ID is empty"},
		{[]string{"tab", "claim"}, "usage: dokod-browser tab claim <tab_id>"},
		{[]string{"tab", "handoff", "--reason", "sign in"}, "pass --tab <tab_id>"},
		{[]string{"tab", "handoff", "--tab", "a"}, "--reason is needed"},
		{[]string{"page", "record", "start"}, "pass --tab <tab_id>"},
		{[]string{"page", "record", "--tab", "a"}, "usage: dokod-browser page record <start|stop> --tab id"},
		{[]string{"page", "record", "start", "--tab", "a", "--fps", "many"}, "must be a whole number"},
		{[]string{"proxy", "write", "set", "--tab", "a"}, "--domains is needed"},
		{[]string{"script", "run"}, "pass --tab <tab_id>"},
		{[]string{"script", "run", "--tab", "a", "--file", "report"}, "must be name=path"},
		{[]string{"tab", "new", "--ephemeral", "a", "b"}, "usage:"},
		{[]string{"tab", "list", "a"}, "usage: dokod-browser tab list"},
		{[]string{"--tab", "a", "--tab", "b", "tab", "list"}, "two different tabs"},
		{[]string{"--tab", "a", "proxy", "list", "--tab", "b"}, "two different tabs"},
		{[]string{"--tab", "a", "tab", "close", "b"}, "two different tabs"},
		{[]string{"--tab", "", "proxy", "list"}, "--tab requires a tab ID"},
		{[]string{"proxy", "list", "--tab", ""}, "tab ID is empty"},
		{[]string{"--tab"}, "--tab requires a value"},
	} {
		got := run(tc.args...)
		if got.code != sock.ExitInvalidArg || got.request != "" ||
			!strings.HasPrefix(got.stderr, "ERROR [INVALID_ARGUMENT]: ") || !strings.Contains(got.stderr, tc.want) {
			t.Errorf("%q = %+v, want %q", tc.args, got, tc.want)
		}
	}
}

func TestErrorsHaveWhatTheReplySays(t *testing.T) {
	for _, tc := range []struct {
		name, reply    string
		stdout, stderr string
	}{
		{
			name:   "error without details",
			reply:  `{"ok":false,"error":{"code":"UNSUPPORTED","message":"no"}}`,
			stderr: "ERROR [UNSUPPORTED]: no\n",
		},
		{
			name: "failed script",
			reply: `{"ok":false,"error":{"code":"SCRIPT_ERROR","message":"line 3: Error: stop","uncertain":true,"details":` +
				`{"tab_id":"tab_1","completed_count":2,"logs":[{"level":"info","text":"<a>\nb"},{"level":"error","text":"c"}],"logsTruncated":true}}}`,
			stderr: "ERROR [SCRIPT_ERROR] (uncertain=true): line 3: Error: stop\n" +
				`details: {"completed_count":2,"logsTruncated":true,"tab_id":"tab_1"}` + "\nlogs:\n" +
				`  {"level":"info","text":"<a>\nb"}` + "\n" + `  {"level":"error","text":"c"}` + "\n",
		},
		{
			name:   "failed form",
			reply:  `{"ok":false,"error":{"code":"TARGET_NOT_FOUND","message":"gone","details":{"completed_count":0,"failed_index":0}}}`,
			stderr: "ERROR [TARGET_NOT_FOUND]: gone\n" + `details: {"completed_count":0,"failed_index":0}` + "\n",
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			run := runner(t, tc.reply)
			if got := run("proxy", "list", "--tab", "tab_1"); got.stdout != tc.stdout || got.stderr != tc.stderr {
				t.Errorf("stdout = %q, stderr = %q; want %q, %q", got.stdout, got.stderr, tc.stdout, tc.stderr)
			}
			if got := run("--json", "proxy", "list", "--tab", "tab_1"); strings.Count(got.stdout, "\n") != 1 || got.stderr != "" {
				t.Errorf("--json printed %q, %q", got.stdout, got.stderr)
			}
		})
	}
}

func TestRecordingOutput(t *testing.T) {
	for reply, want := range map[string]string{
		`{"ok":true,"data":{"file_path":"/a/recording.mp4","duration_ms":4250,"truncated":false}}`:                               "/a/recording.mp4\n(4.2s)\n",
		`{"ok":true,"data":{"file_path":"/a/recording.mp4","duration_ms":900,"truncated":true,"truncated_reason":"tab_closed"}}`: "/a/recording.mp4\n(0.9s. It ended early: tab_closed)\n",
	} {
		if got := runner(t, reply)("page", "record", "stop", "--tab", "tab_1"); got.stdout != want {
			t.Errorf("stdout = %q, want %q", got.stdout, want)
		}
	}
}
