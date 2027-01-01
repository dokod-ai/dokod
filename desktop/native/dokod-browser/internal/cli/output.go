package cli

import (
	"encoding/json"
	"fmt"
	"io"
	"maps"

	"github.com/dokod-ai/dokod/desktop/native/dokod-browser/internal/sock"
)

func writeCLIError(stdout, stderr io.Writer, jsonOut bool, exitCode int, code, message string, uncertain bool, fullResp ...sock.Response) int {
	if jsonOut {
		var resp sock.Response
		if len(fullResp) > 0 {
			resp = fullResp[0]
		} else {
			resp = sock.Response{
				OK: false,
				Error: &sock.Error{
					Code:      code,
					Message:   message,
					Uncertain: uncertain,
				},
			}
		}
		writeJSON(stdout, resp)
		return exitCode
	}
	if uncertain {
		fmt.Fprintf(stderr, "ERROR [%s] (uncertain=true): %s\n", code, message)
	} else {
		fmt.Fprintf(stderr, "ERROR [%s]: %s\n", code, message)
	}
	if len(fullResp) > 0 && fullResp[0].Error != nil {
		printErrorDetails(stderr, fullResp[0].Error.Details)
	}
	return exitCode
}

// printErrorDetails prints what else dokod.app said about an error: on one line, with
// the logs of a script under it.
func printErrorDetails(stderr io.Writer, details map[string]any) {
	details = maps.Clone(details)
	logs, _ := details["logs"].([]any)
	if len(logs) > 0 {
		delete(details, "logs")
	}
	if len(details) > 0 {
		fmt.Fprint(stderr, "details: ")
		writeJSON(stderr, details)
	}
	if len(logs) == 0 {
		return
	}
	fmt.Fprintln(stderr, "logs:")
	for _, entry := range logs {
		// As JSON, so that a log of several lines stays on one.
		fmt.Fprint(stderr, "  ")
		writeJSON(stderr, entry)
	}
}

// writeJSON writes a value on one line.
func writeJSON(w io.Writer, value any) {
	enc := json.NewEncoder(w)
	enc.SetEscapeHTML(false)
	_ = enc.Encode(value)
}

func printHumanSuccess(stdout io.Writer, method string, resp sock.Response) {
	if method == "page record" {
		var out struct {
			FilePath        string `json:"file_path"`
			DurationMS      int64  `json:"duration_ms"`
			TruncatedReason string `json:"truncated_reason"`
		}
		if json.Unmarshal(resp.Data, &out) == nil && out.FilePath != "" {
			fmt.Fprintln(stdout, out.FilePath)
			fmt.Fprintf(stdout, "(%.1fs", float64(out.DurationMS)/1000)
			if out.TruncatedReason != "" {
				fmt.Fprintf(stdout, ". It ended early: %s", out.TruncatedReason)
			}
			fmt.Fprintln(stdout, ")")
			return
		}
	}
	if len(resp.Data) > 0 {
		fmt.Fprintln(stdout, string(resp.Data))
	} else {
		fmt.Fprintln(stdout, "{}")
	}
}
