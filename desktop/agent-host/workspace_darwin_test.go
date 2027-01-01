//go:build darwin && arm64

package main

import (
	"io"
	"net"
	"testing"
	"time"
)

func TestWorkspaceFollowsGatewayRestart(t *testing.T) {
	listen := func() net.Listener {
		l, err := net.Listen("tcp4", "127.0.0.1:0")
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { l.Close() })
		return l
	}
	var g workspaceGateway
	guest := listen()
	go g.serve(t.Context(), guest)
	connect := func() net.Conn {
		c, err := net.Dial("tcp", guest.Addr().String())
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { c.Close() })
		c.SetDeadline(time.Now().Add(3 * time.Second))
		return c
	}
	rejected := func() {
		if n, err := connect().Read(make([]byte, 1)); n != 0 || err != io.EOF {
			t.Fatalf("missing gateway: %d %v", n, err)
		}
	}
	rejected()
	for _, message := range []string{"first", "second"} {
		mac := listen()
		g.port.Store(uint32(mac.Addr().(*net.TCPAddr).Port))
		done := make(chan error, 1)
		go func() {
			c, err := mac.Accept()
			if err == nil {
				defer c.Close()
				c.SetDeadline(time.Now().Add(3 * time.Second))
				b := make([]byte, 4)
				if _, err = io.ReadFull(c, b); err == nil && string(b) == "ping" {
					_, err = io.WriteString(c, message)
				}
			}
			done <- err
		}()
		c := connect()
		if _, err := io.WriteString(c, "ping"); err != nil {
			t.Fatal(err)
		}
		got, err := io.ReadAll(c)
		if err != nil || string(got) != message {
			t.Fatal(string(got), err)
		}
		if err := <-done; err != nil {
			t.Fatal(err)
		}
		g.port.Store(0)
		mac.Close()
		rejected()
	}
}
