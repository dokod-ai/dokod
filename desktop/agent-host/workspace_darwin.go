//go:build darwin && arm64

package main

import (
	"context"
	"errors"
	"io"
	"net"
	"strconv"
	"sync/atomic"
	"time"
)

// Only the daemon supplies the port. The guest opens a byte stream and
// cannot select a host or a service on the Mac.
type workspaceGateway struct {
	port     atomic.Uint32
	writes   atomic.Int32
	activity func(time.Time, bool)
}

// The carrier stays open for idle sessions. Count blocked forwarding,
// not the lifetime of the socket or the regular WebSocket heartbeats.
type workspaceWriter struct {
	dst    io.Writer
	writes *atomic.Int32
}

func (w workspaceWriter) Write(p []byte) (int, error) {
	w.writes.Add(1)
	defer w.writes.Add(-1)
	return w.dst.Write(p)
}

func (g *workspaceGateway) serve(ctx context.Context, listener net.Listener) {
	for {
		guest, err := listener.Accept()
		if err != nil {
			if ctx.Err() == nil && !errors.Is(err, net.ErrClosed) {
				vmFailure("workspace_accept", err)
			}
			return
		}
		go g.forwardWorkspace(guest, g.port.Load())
	}
}

func (g *workspaceGateway) forwardWorkspace(guest net.Conn, port uint32) {
	defer guest.Close()
	if port == 0 {
		vmFailure("gateway_missing", errors.New("gateway not ready"))
		return
	}
	gateway, err := net.Dial("tcp4", "127.0.0.1:"+strconv.Itoa(int(port)))
	if err != nil {
		vmFailure("gateway_dial", err)
		return
	}
	defer gateway.Close()
	// The carrier is a WebSocket. Closing either side ends the stream.
	done := make(chan struct{})
	go func() { io.Copy(workspaceWriter{gateway, &g.writes}, guest); gateway.Close(); close(done) }()
	io.Copy(workspaceWriter{guest, &g.writes}, gateway)
	guest.Close()
	<-done
}
