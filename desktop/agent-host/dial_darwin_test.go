//go:build darwin && arm64

package main

import (
	"context"
	"encoding/binary"
	"io"
	"net"
	"os"
	"path/filepath"
	"sync/atomic"
	"testing"
	"time"
)

func fakeDialHelper(t *testing.T, script string) string {
	t.Helper()
	path := filepath.Join(t.TempDir(), "tunnel-native")
	if err := os.WriteFile(path, []byte(script), 0o700); err != nil {
		t.Fatal(err)
	}
	return path
}

func TestHostDialForwardsOpenDataAndEndFrames(t *testing.T) {
	helper := fakeDialHelper(t, `#!/usr/bin/env python3
import json, os, socket, struct, sys

def read_ctrl(f):
    n = struct.unpack("!I", f.read(4))[0]
    return json.loads(f.read(n))

def write_ctrl(f, obj):
    b = json.dumps(obj).encode()
    f.write(struct.pack("!I", len(b)) + b)
    f.flush()

init = read_ctrl(sys.stdin.buffer)
assert init["relay_url"] == "https://relay.test/"
assert init["endpoint"]["mode"] == "dial"
# A Mac dialing another Mac can use its LAN. Only cloud Dials opt out.
assert not init["endpoint"].get("public_candidates_only", False)
sock_path = init["endpoint"]["socket"]

srv = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
srv.bind(sock_path)
srv.listen(1)
write_ctrl(sys.stdout.buffer, {"type": "reply", "code": "ok", "endpoint_id": "host-peer-1"})

conn, _ = srv.accept()
raw = conn.makefile("rwb", buffering=0)
req = read_ctrl(raw)
assert req["owner"] == "mac-b"
assert req["grant"] == "g1"
write_ctrl(raw, {"code": "ok"})
payload = raw.read(5)
assert payload == b"hello"
reply = b"world"
raw.write(struct.pack("!BI", 1, len(reply)) + reply)
raw.write(struct.pack("!BI", 2, 0))
raw.close()
conn.close()
srv.close()
sys.stdin.buffer.read()
`)

	ln, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer ln.Close()

	var writes atomic.Int32
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	go newHostDial(helper, &writes).serve(ctx, ln)

	guest, err := net.Dial("tcp4", ln.Addr().String())
	if err != nil {
		t.Fatal(err)
	}
	defer guest.Close()
	_ = guest.SetDeadline(time.Now().Add(10 * time.Second))

	if err := writeDialControl(guest, map[string]string{"relay_url": "https://relay.test/"}); err != nil {
		t.Fatal(err)
	}
	var ready struct {
		Code       string `json:"code"`
		EndpointID string `json:"endpoint_id"`
	}
	if err := readDialControl(guest, &ready); err != nil {
		t.Fatal(err)
	}
	if ready.Code != "ok" || ready.EndpointID != "host-peer-1" {
		t.Fatalf("unexpected ready: %+v", ready)
	}

	if err := writeDialControl(guest, map[string]any{
		"owner":     "mac-b",
		"addresses": []string{"192.0.2.1:4242"},
		"grant":     "g1",
	}); err != nil {
		t.Fatal(err)
	}
	var openReply struct {
		Code string `json:"code"`
	}
	if err := readDialControl(guest, &openReply); err != nil {
		t.Fatal(err)
	}
	if openReply.Code != "ok" {
		t.Fatalf("open code = %q", openReply.Code)
	}
	if _, err := guest.Write([]byte("hello")); err != nil {
		t.Fatal(err)
	}

	var hdr [5]byte
	if _, err := io.ReadFull(guest, hdr[:]); err != nil {
		t.Fatal(err)
	}
	if hdr[0] != 1 {
		t.Fatalf("kind = %d, want DATA (1)", hdr[0])
	}
	n := binary.BigEndian.Uint32(hdr[1:])
	got := make([]byte, n)
	if _, err := io.ReadFull(guest, got); err != nil {
		t.Fatal(err)
	}
	if string(got) != "world" {
		t.Fatalf("payload = %q, want world", got)
	}
	if _, err := io.ReadFull(guest, hdr[:]); err != nil {
		t.Fatal(err)
	}
	if hdr[0] != 2 || binary.BigEndian.Uint32(hdr[1:]) != 0 {
		t.Fatalf("expected END frame, got %v", hdr)
	}
}

func TestHostDialRejectsInvalidRelayURLWithoutStartingHelper(t *testing.T) {
	marker := filepath.Join(t.TempDir(), "ran")
	helper := fakeDialHelper(t, "#!/bin/sh\ntouch "+marker+"\nexit 1\n")

	ln, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer ln.Close()

	var writes atomic.Int32
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	go newHostDial(helper, &writes).serve(ctx, ln)

	for _, raw := range []string{"", "http://127.0.0.1:8080/", "https://user:pass@relay.test/"} {
		guest, err := net.Dial("tcp4", ln.Addr().String())
		if err != nil {
			t.Fatal(err)
		}
		_ = guest.SetDeadline(time.Now().Add(5 * time.Second))
		if err := writeDialControl(guest, map[string]string{"relay_url": raw}); err != nil {
			guest.Close()
			t.Fatal(err)
		}
		var reply struct {
			Code string `json:"code"`
		}
		if err := readDialControl(guest, &reply); err != nil {
			guest.Close()
			t.Fatal(err)
		}
		guest.Close()
		if reply.Code != "invalid_request" {
			t.Fatalf("relay %q: code = %q, want invalid_request", raw, reply.Code)
		}
	}
	if _, err := os.Stat(marker); !os.IsNotExist(err) {
		t.Fatal("helper should not have started for invalid relay URLs")
	}
}
