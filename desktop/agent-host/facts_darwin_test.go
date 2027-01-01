//go:build darwin && arm64

package main

import (
	"context"
	"encoding/json"
	"errors"
	"net/http/httputil"
	"testing"
	"time"
)

func TestOnlyASingleNewProcessIsThisVM(t *testing.T) {
	others := map[int]bool{10: true, 11: true}
	for _, tc := range []struct {
		now  []int
		want int
	}{{[]int{10, 11, 12}, 12}, {[]int{10, 12}, 12}, {[]int{10, 11}, 0}, {[]int{10, 12, 13}, 0}, {nil, 0}} {
		if got := newProcess(others, tc.now); got != tc.want {
			t.Errorf("newProcess(%v) = %d, want %d", tc.now, got, tc.want)
		}
	}
}

// vmLines runs one VM and returns its vm.ready and vm.stopped lines.
func vmLines(t *testing.T, launch func(*host, context.Context, func(*httputil.ReverseProxy)) error) map[string]map[string]any {
	t.Helper()
	out := captureVMLog(t)
	h := &host{ctx: t.Context(), state: "STATE_STOPPED"}
	h.launch = func(ctx context.Context, ready func(*httputil.ReverseProxy)) error { return launch(h, ctx, ready) }
	h.start(t.Context())
	h.stop()
	lines := map[string]map[string]any{}
	for decoder := json.NewDecoder(out); decoder.More(); {
		var line map[string]any
		if err := decoder.Decode(&line); err != nil {
			t.Fatal(err)
		}
		lines[line["msg"].(string)] = line
	}
	return lines
}

func has(line map[string]any, keys ...string) bool {
	for _, key := range keys {
		if line[key] == nil {
			return false
		}
	}
	return true
}

func TestReadyVMReportsItsStepsAndItsMemory(t *testing.T) {
	lines := vmLines(t, func(h *host, ctx context.Context, ready func(*httputil.ReverseProxy)) error {
		f := h.vm.facts
		f.mark(&f.running)
		f.guestBooted()
		f.memory, f.limit = 3<<30, 8<<30
		ready(proxy("", nil))
		<-ctx.Done()
		return nil
	})
	if !has(lines["vm.ready"], "duration_ms", "prepare_ms", "boot_ms", "agent_ready_ms") {
		t.Fatal(lines)
	}
	stopped := lines["vm.stopped"]
	if !has(stopped, "uptime_ms") || stopped["step"] != nil || stopped["memory_mb"] != float64(3072) || stopped["memory_limit_mb"] != float64(8192) {
		t.Fatal(stopped)
	}
}

func TestVMOfUnknownProcessLeavesMemoryOut(t *testing.T) {
	stopped := vmLines(t, func(_ *host, ctx context.Context, ready func(*httputil.ReverseProxy)) error {
		ready(proxy("", nil))
		return errors.New("lost")
	})["vm.stopped"]
	if !has(stopped, "uptime_ms") || stopped["cause"] != "failure" || stopped["memory_mb"] != nil || stopped["memory_limit_mb"] != nil {
		t.Fatal(stopped)
	}
}

func TestFailedStartNamesItsStep(t *testing.T) {
	for _, tc := range []struct {
		step     string
		finished func(*runFacts)
		keys     []string
	}{
		{"prepare", func(*runFacts) {}, nil},
		{"boot", func(f *runFacts) { f.mark(&f.running) }, []string{"prepare_ms"}},
		{"agent_ready", func(f *runFacts) { f.mark(&f.running); f.guestBooted() }, []string{"prepare_ms", "boot_ms"}},
	} {
		stopped := vmLines(t, func(h *host, _ context.Context, _ func(*httputil.ReverseProxy)) error {
			tc.finished(h.vm.facts)
			return errors.New("failed")
		})["vm.stopped"]
		if stopped["step"] != tc.step || !has(stopped, tc.keys...) || stopped["agent_ready_ms"] != nil || stopped["uptime_ms"] != nil {
			t.Errorf("%s: %v", tc.step, stopped)
		}
	}
}

func TestCancelledStartIsNoFailure(t *testing.T) {
	out := captureVMLog(t)
	entered := make(chan struct{})
	h := &host{ctx: t.Context(), state: "STATE_STOPPED", launch: func(ctx context.Context, _ func(*httputil.ReverseProxy)) error {
		close(entered)
		<-ctx.Done()
		return ctx.Err()
	}}
	go h.start(t.Context())
	<-entered
	h.stop()
	var stopped map[string]any
	for decoder := json.NewDecoder(out); decoder.More(); {
		stopped = nil
		if err := decoder.Decode(&stopped); err != nil {
			t.Fatal(err)
		}
	}
	if stopped["cause"] != "shutdown" || stopped["step"] != nil || stopped["uptime_ms"] != nil {
		t.Fatal(stopped)
	}
}

func TestStepsLeaveOutWhatDidNotEnd(t *testing.T) {
	start := time.Now()
	f := &runFacts{started: start, running: start.Add(300 * time.Millisecond), booted: start.Add(2700 * time.Millisecond), serving: start.Add(4200 * time.Millisecond)}
	if got := f.steps(); len(got) != 6 || got[1] != int64(300) || got[3] != int64(2400) || got[5] != int64(1500) {
		t.Fatal(got)
	}
}
