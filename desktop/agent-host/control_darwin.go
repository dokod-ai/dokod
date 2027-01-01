//go:build darwin && arm64

package main

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"net"
	"os"
	"time"
)

// A lost management stream interrupts the idle window, not the VM or its
// RPC proxy. Boot credentials never enter this loop.
type guestMonitor struct {
	gateway *workspaceGateway
	link    vmNetwork
	lost    time.Time
}

func (m *guestMonitor) run(ctx context.Context, c net.Conn, stopped <-chan struct{}, dial func() (net.Conn, error), requestStop func() (bool, error)) error {
	delay := 100 * time.Millisecond
	for {
		if c != nil {
			err := m.session(ctx, c, stopped)
			if err == nil {
				break
			}
			c.Close()
			if m.lost.IsZero() {
				m.lost = time.Now()
			}
			if m.gateway.activity != nil {
				m.gateway.activity(time.Now(), true)
			}
			c = nil
		}
		// Connect waits for VZ's callback. Have at most one outstanding request
		// and let VZ stop even if the callback hasn't arrived yet.
		result := make(chan net.Conn)
		go func(wait time.Duration) {
			select {
			case <-ctx.Done():
				return
			case <-stopped:
				return
			case <-time.After(wait):
			}
			start := time.Now()
			conn, err := dial()
			if err != nil {
				vmFailure("control_connect", err, "duration_ms", elapsed(start))
				conn = nil
			}
			select {
			case result <- conn:
				return
			case <-ctx.Done():
			case <-stopped:
			}
			if conn != nil {
				conn.Close()
			}
		}(delay)
		delay = min(delay*2, 10*time.Second)
		select {
		case c = <-result:
			continue
		case <-stopped:
		case <-ctx.Done():
		}
		break
	}
	if c != nil {
		defer c.Close()
	}
	if ctx.Err() == nil {
		return vmFailure("unexpected_stop", errors.New("VM stopped unexpectedly"))
	}
	return shutdownGuest(c, stopped, requestStop)
}

type guestEvent struct {
	Type string
	Busy *bool
}

func (m *guestMonitor) session(ctx context.Context, c net.Conn, stopped <-chan struct{}) error {
	events := make(chan guestEvent)
	var readErr error
	var reading time.Time
	go func() {
		defer close(events)
		in := json.NewDecoder(c)
		for {
			var event guestEvent
			reading = time.Now()
			if readErr = in.Decode(&event); readErr != nil {
				return
			}
			events <- event
		}
	}()
	defer func() {
		// Interrupt Decode and drain an event already being delivered.
		c.SetReadDeadline(time.Now())
		for range events {
		}
	}()
	poll := time.NewTimer(activityInterval)
	defer poll.Stop()
	if !m.lost.IsZero() {
		poll.Reset(0)
	}
	var pending time.Time
	for {
		select {
		case <-ctx.Done():
			return nil
		case <-stopped:
			return nil
		case event, ok := <-events:
			if !ok {
				return vmFailure("control_read", readErr, "duration_ms", elapsed(reading))
			}
			switch event.Type {
			case "activity":
				if pending.IsZero() {
					continue
				}
				if time.Since(pending) >= activityInterval {
					return vmFailure("activity_reply", os.ErrDeadlineExceeded, "duration_ms", elapsed(pending))
				}
				pending = time.Time{}
				if !m.lost.IsZero() {
					slog.Info("vm.reconnected", "duration_ms", elapsed(m.lost))
					m.lost = time.Time{}
				}
				if g := m.gateway; g.activity != nil {
					g.activity(time.Now(), event.Busy == nil || *event.Busy || g.writes.Load() != 0)
				}
			case "network-stalled":
				select {
				case m.link.stalled <- struct{}{}:
				case <-ctx.Done():
					return nil
				case <-stopped:
					return nil
				}
			}
		case <-poll.C:
			// No IDs on this stream. Discard a late reply with the stream
			// instead of allowing it to answer the next query.
			if !pending.IsZero() {
				return vmFailure("activity_reply", os.ErrDeadlineExceeded, "duration_ms", elapsed(pending))
			}
			pending = time.Now()
			poll.Reset(activityInterval)
			c.SetWriteDeadline(pending.Add(2 * time.Second))
			if err := json.NewEncoder(c).Encode(map[string]string{"type": "activity"}); err != nil {
				return vmFailure("activity_write", err, "duration_ms", elapsed(pending))
			}
		case <-m.link.restarted:
			writing := time.Now()
			if err := notifyNetworkChange(c); err != nil {
				// The replacement network still needs its clock/uplink reset.
				select {
				case m.link.restarted <- struct{}{}:
				default:
				}
				return vmFailure("network_write", err, "duration_ms", elapsed(writing))
			}
		}
	}
}

func shutdownGuest(control net.Conn, stopped <-chan struct{}, requestStop func() (bool, error)) error {
	timeout := time.NewTimer(10 * time.Second)
	defer timeout.Stop()
	requested, err := requestStop()
	if err != nil {
		vmFailure("request_stop", err)
	}
	if control != nil {
		// RequestStop can succeed without delivering a power key to Linux.
		if requested {
			select {
			case <-stopped:
				return nil
			case <-time.After(5 * time.Second):
			}
		}
		writing := time.Now()
		control.SetWriteDeadline(writing.Add(2 * time.Second))
		if err := json.NewEncoder(control).Encode(map[string]string{"type": "shutdown"}); err != nil {
			vmFailure("shutdown_write", err, "duration_ms", elapsed(writing))
		}
	}
	select {
	case <-stopped:
		return nil
	case <-timeout.C:
		return vmFailure("shutdown_timeout", errors.New("guest did not shut down in time"))
	}
}
