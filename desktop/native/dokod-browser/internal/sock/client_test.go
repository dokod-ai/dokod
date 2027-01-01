package sock

import (
	"net"
	"os"
	"path/filepath"
	"testing"
)

func TestSocketOwnedByAnotherUserIsRejected(t *testing.T) {
	// Unix socket paths are limited to about 104 bytes, so t.TempDir() is too long.
	dir, err := os.MkdirTemp("/tmp", "dokod-sock-")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.RemoveAll(dir) })
	path := filepath.Join(dir, "browser.sock")
	listener, err := net.Listen("unix", path)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = listener.Close() })
	if err := os.Chmod(path, 0o600); err != nil {
		t.Fatal(err)
	}

	if code, rpcErr := checkSocketSecurity(path, uint32(os.Geteuid())); code != ExitOK || rpcErr != nil {
		t.Fatalf("own socket: code=%d err=%+v", code, rpcErr)
	}
	code, rpcErr := checkSocketSecurity(path, uint32(os.Geteuid())+1)
	if code != ExitInvalidArg || rpcErr == nil || rpcErr.Code != "INVALID_ARGUMENT" {
		t.Fatalf("expected exit 2 INVALID_ARGUMENT, got code=%d err=%+v", code, rpcErr)
	}
}
