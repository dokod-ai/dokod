//go:build darwin && arm64

package main

import (
	"os/exec"
	"testing"
	"time"
)

func TestNetworkProcessRecovery(t *testing.T) {
	// Use a real process so the test observes Wait and shutdown ordering.
	start := func() (*exec.Cmd, error) {
		cmd := exec.Command("/bin/sleep", "60")
		return cmd, cmd.Start()
	}
	first, err := start()
	if err != nil {
		t.Fatal(err)
	}
	replacements := make(chan *exec.Cmd, 2)
	link := vmNetwork{stalled: make(chan struct{}, 1), restarted: make(chan struct{}, 1)}
	stop, done := make(chan struct{}), make(chan struct{})
	go func() {
		defer close(done)
		superviseNetwork(first, func() (*exec.Cmd, error) {
			next, err := start()
			if err == nil {
				replacements <- next
			}
			return next, err
		}, link, stop)
	}()
	child := first
	defer func() {
		close(stop)
		select {
		case <-done:
			if child.ProcessState == nil {
				t.Error("network process not reaped at VM shutdown")
			}
		case <-time.After(5 * time.Second):
			t.Error("network supervision did not stop")
		}
	}()
	awaitReplacement := func() {
		t.Helper()
		select {
		case next := <-replacements:
			if child.ProcessState == nil {
				t.Error("two processes own the same endpoint")
			}
			child = next
			select {
			case <-link.restarted:
			case <-time.After(5 * time.Second):
				t.Fatal("guest did not receive network reset")
			}
		case <-time.After(5 * time.Second):
			t.Fatal("network process was not replaced")
		}
	}
	if err := child.Process.Kill(); err != nil {
		t.Fatal(err)
	}
	awaitReplacement()
	link.stalled <- struct{}{}
	awaitReplacement()
}
