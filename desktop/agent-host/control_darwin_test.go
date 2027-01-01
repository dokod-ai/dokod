//go:build darwin && arm64

package main

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net"
	"strings"
	"testing"
	"testing/synctest"
	"time"
)

func TestLateIdleCannotShutDownVM(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		ctx, cancel := context.WithCancel(t.Context())
		defer cancel()
		start := time.Now()
		h := &host{lastUse: start, lastSample: start, state: "STATE_RUNNING", vm: &run{cancel: cancel}}
		m := guestMonitor{gateway: &workspaceGateway{activity: h.activity}}
		first, old := net.Pipe()
		defer old.Close()
		next, fresh := net.Pipe()
		defer fresh.Close()
		stopped := make(chan struct{})
		done := make(chan error, 1)
		go func() {
			done <- m.run(ctx, first, stopped, func() (net.Conn, error) { return next, nil }, func() (bool, error) { close(stopped); return true, nil })
		}()
		read := func(in *json.Decoder) {
			t.Helper()
			var event guestEvent
			if err := in.Decode(&event); err != nil || event.Type != "activity" {
				t.Fatalf("expected activity, got %v, %v", event, err)
			}
		}
		idle := func(c net.Conn) {
			if _, err := io.WriteString(c, `{"type":"activity","busy":false}`); err != nil {
				t.Fatal(err)
			}
			synctest.Wait()
		}
		in := json.NewDecoder(old)
		for range 38 {
			read(in)
			time.Sleep(200 * time.Millisecond)
			idle(old)
		}
		read(in) // #39 stays unanswered until the next poll at 10m.
		var event guestEvent
		if err := in.Decode(&event); !errors.Is(err, io.EOF) {
			t.Fatal("old stream still usable", event, err)
		}
		in = json.NewDecoder(fresh)
		read(in)
		idle(fresh)
		if ctx.Err() != nil || time.Since(start) < idleWindow {
			t.Fatal("old idle samples triggered shutdown")
		}
		for range int(idleWindow / activityInterval) {
			read(in)
			idle(fresh)
		}
		if ctx.Err() == nil || h.vm.stopReason != "idle" {
			t.Fatal("continuous idle did not stop the VM")
		}
		if err := <-done; err != nil {
			t.Fatal(err)
		}
	})
}

func TestReconnectRestoresManagementOnly(t *testing.T) {
	log := captureVMLog(t)
	synctest.Test(t, func(t *testing.T) {
		ctx, cancel := context.WithCancel(t.Context())
		defer cancel()
		first, peer := net.Pipe()
		peer.Close()
		next, guest := net.Pipe()
		defer guest.Close()
		stopped := make(chan struct{})
		m := guestMonitor{gateway: &workspaceGateway{}, link: vmNetwork{restarted: make(chan struct{}, 1), stalled: make(chan struct{}, 1)}}
		attempts := 0
		dial := func() (net.Conn, error) {
			attempts++
			if attempts == 1 {
				m.link.restarted <- struct{}{}
				return nil, errors.New("not ready")
			}
			return next, nil
		}
		done := make(chan error, 1)
		go func() {
			done <- m.run(ctx, first, stopped, dial, func() (bool, error) { close(stopped); return true, nil })
		}()
		in := json.NewDecoder(guest)
		var network []string
		for range 3 {
			var event guestEvent
			if err := in.Decode(&event); err != nil {
				t.Fatal(err)
			}
			if event.Type == "activity" {
				if _, err := io.WriteString(guest, `{"type":"activity","busy":true}`); err != nil {
					t.Fatal(err)
				}
			} else {
				network = append(network, event.Type)
			}
		}
		if strings.Join(network, ",") != "time,network-changed" {
			t.Fatal(network)
		}
		if _, err := io.WriteString(guest, `{"type":"network-stalled"}`); err != nil {
			t.Fatal(err)
		}
		<-m.link.stalled
		cancel()
		if err := <-done; err != nil {
			t.Fatal(err)
		}
		if attempts != 2 || !strings.Contains(log.String(), "vm.reconnected") {
			t.Fatal(log.String())
		}
	})
}

func TestShutdownDuringReconnect(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		ctx, cancel := context.WithCancel(t.Context())
		defer cancel()
		first, guest := net.Pipe()
		guest.Close()
		late, peer := net.Pipe()
		defer peer.Close()
		dialing, release, stopped := make(chan struct{}), make(chan struct{}), make(chan struct{})
		m := guestMonitor{gateway: &workspaceGateway{}}
		done := make(chan error, 1)
		go func() {
			done <- m.run(ctx, first, stopped, func() (net.Conn, error) { close(dialing); <-release; return late, nil }, func() (bool, error) { close(stopped); return true, nil })
		}()
		<-dialing
		cancel()
		if err := <-done; err != nil {
			t.Fatal(err)
		}
		close(release)
		if _, err := peer.Read(make([]byte, 1)); !errors.Is(err, io.EOF) {
			t.Fatal(err)
		}
	})
}
