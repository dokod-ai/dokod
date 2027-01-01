//go:build darwin && arm64

package main

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net"
	"os"
	"os/exec"
	"syscall"
	"time"

	"github.com/Code-Hex/vz/v3"
)

// A host error can include a credentialed URL, a disk path or NSError.UserInfo.
// Keep the stage and system codes, never the original text.
func diagnosticError(err error) []any {
	var native *vz.NSError
	var errno syscall.Errno
	var syntax *json.SyntaxError
	var invalid *json.UnmarshalTypeError
	var exit *exec.ExitError
	var network net.Error
	switch {
	case err == nil:
		return nil
	case errors.Is(err, io.EOF):
		return []any{"reason", "eof"}
	case errors.Is(err, io.ErrUnexpectedEOF):
		return []any{"reason", "truncated"}
	case errors.Is(err, context.Canceled):
		return []any{"reason", "cancelled"}
	case errors.Is(err, net.ErrClosed), errors.Is(err, os.ErrClosed), errors.Is(err, io.ErrClosedPipe):
		return []any{"reason", "closed"}
	case errors.As(err, &native):
		return []any{"reason", "native", "native_code", native.Code, "domain", native.Domain}
	case errors.As(err, &errno):
		return []any{"reason", "system", "errno", int(errno)}
	case errors.As(err, &network) && network.Timeout():
		return []any{"reason", "timeout"}
	case errors.As(err, &syntax), errors.As(err, &invalid):
		return []any{"reason", "invalid_json"}
	case errors.As(err, &exit):
		return []any{"reason", "exit", "exit_code", exit.ExitCode(), "signal", int(exit.Sys().(syscall.WaitStatus).Signal())}
	default:
		return []any{"reason", "unknown"}
	}
}

func vmFailure(stage string, err error, attrs ...any) error {
	fields := append([]any{"stage", stage}, diagnosticError(err)...)
	slog.Error("vm.failure", append(fields, attrs...)...)
	return err
}

func elapsed(start time.Time) int64 { return time.Since(start).Milliseconds() }
