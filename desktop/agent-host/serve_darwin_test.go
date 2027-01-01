//go:build darwin && arm64

package main

import (
	"context"
	"errors"
	"net"
	"net/http"
	"net/http/httptest"
	"net/http/httputil"
	"net/url"
	"sync/atomic"
	"testing"
	"time"
)

func post(h *host, path string) *httptest.ResponseRecorder {
	w := httptest.NewRecorder()
	h.ServeHTTP(w, httptest.NewRequest("POST", path, nil))
	return w
}

func TestOnlineComputerWithStoppedVM(t *testing.T) {
	h := &host{ctx: t.Context(), state: "STATE_STOPPED", launch: func(context.Context, func(*httputil.ReverseProxy)) error {
		t.Error("started a stopped VM")
		return errors.New("unexpected launch")
	}}
	for _, name := range []string{"Describe", "CurrentLogin", "ListAgentActions", "CancelTurn", "DeleteSession", "ReadUsageLimits", "QueryTurn", "StartWarmCompaction", "AnswerInFork", "AlignExtensions"} {
		if w := post(h, agentService+name); w.Code != 503 {
			t.Errorf("%s: got %d", name, w.Code)
		}
	}
	w := httptest.NewRecorder()
	h.ServeHTTP(w, httptest.NewRequest("GET", terminal, nil))
	if w.Code != 503 || post(h, vmService+"Status").Body.String() != "{\"state\":\"STATE_STOPPED\"}\n" {
		t.Fatal("terminal or query started VM")
	}
}

func TestConcurrentExecutionSharesGuest(t *testing.T) {
	guest := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer test" || r.URL.Path != agentService+"InstallAgent" {
			t.Error("request did not reach guest with its control key")
		}
		w.WriteHeader(http.StatusConflict)
		w.Write([]byte(`{"code":"aborted"}`))
	}))
	defer guest.Close()
	var launches atomic.Int32
	h := &host{ctx: t.Context(), launch: func(ctx context.Context, ready func(*httputil.ReverseProxy)) error {
		launches.Add(1)
		ready(proxy("test", func(ctx context.Context, _, _ string) (net.Conn, error) {
			return (&net.Dialer{}).DialContext(ctx, "tcp", guest.Listener.Addr().String())
		}))
		<-ctx.Done()
		return nil
	}}
	defer h.stop()
	responses := make(chan *httptest.ResponseRecorder, 4)
	for range cap(responses) {
		go func() { responses <- post(h, agentService+"InstallAgent") }()
	}
	for range cap(responses) {
		w := <-responses
		if w.Code != 409 || w.Body.String() != `{"code":"aborted"}` {
			t.Errorf("guest refusal changed: %d %s", w.Code, w.Body)
		}
	}
	if post(h, vmService+"Prewarm").Code != 200 || launches.Load() != 1 {
		t.Fatal("expected one boot")
	}
}

func TestFailedBootCanRetry(t *testing.T) {
	var launches atomic.Int32
	h := &host{ctx: t.Context(), launch: func(ctx context.Context, ready func(*httputil.ReverseProxy)) error {
		launches.Add(1)
		return errors.New("boot failed")
	}}
	for range 2 {
		if post(h, vmService+"Prewarm").Code != 503 {
			t.Fatal("boot succeeded")
		}
	}
	if launches.Load() != 2 {
		t.Fatal("could not retry")
	}
}

func TestColdStartOutlivesFirstCaller(t *testing.T) {
	release := make(chan struct{})
	var launched atomic.Int32
	h := &host{ctx: t.Context(), launch: func(ctx context.Context, ready func(*httputil.ReverseProxy)) error {
		launched.Add(1)
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-release:
		}
		ready(proxy("test", nil))
		<-ctx.Done()
		return nil
	}}
	defer h.stop()
	w := httptest.NewRecorder()
	req := httptest.NewRequest("POST", agentService+"InstallAgent", nil)
	req.Header.Set("Connect-Timeout-Ms", "10")
	h.ServeHTTP(w, req)
	if w.Code != 503 {
		t.Fatal(w.Code)
	}
	close(release)
	if post(h, vmService+"Prewarm").Code != 200 || launched.Load() != 1 {
		t.Fatal("did not share guest")
	}
}

func TestIdleRequiresContinuousEvidence(t *testing.T) {
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	now := time.Now()
	h := &host{vm: &run{cancel: cancel}, state: "STATE_RUNNING", lastUse: now, lastSample: now}
	sample := func(busy bool) { now = now.Add(activityInterval); h.activity(now, busy) }
	for _, guard := range []string{"busy", "terminal", "missing"} {
		for range int(idleWindow/activityInterval) - 1 {
			sample(false)
		}
		switch guard {
		case "busy":
			sample(true)
		case "terminal":
			h.inflight = 1
			sample(false)
			h.inflight = 0
		case "missing":
			now = now.Add(time.Minute)
			sample(false)
		}
		if ctx.Err() != nil {
			t.Fatal("stopped with", guard)
		}
	}
	for range int(idleWindow / activityInterval) {
		sample(false)
	}
	if ctx.Err() == nil || h.state != "STATE_STOPPING" {
		t.Fatal("idle VM still running")
	}
}

func TestBackgroundRequestsLeaveTheIdleWindowAlone(t *testing.T) {
	quiet := time.Now().Add(-idleWindow / 2)
	var h *host
	guest := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h.mu.Lock()
		defer h.mu.Unlock()
		if held := h.inflight > 0; held != (r.URL.Path == agentService+"QueryTurn") {
			t.Errorf("%s holds the VM: %v", r.URL.Path, held)
		}
	}))
	defer guest.Close()
	target, err := url.Parse(guest.URL)
	if err != nil {
		t.Fatal(err)
	}
	h = &host{ctx: t.Context(), state: "STATE_RUNNING", lastUse: quiet, vm: &run{agent: httputil.NewSingleHostReverseProxy(target)}}
	for _, name := range []string{"AnswerInFork", "AlignExtensions"} {
		if w := post(h, agentService+name); w.Code != 200 || !h.lastUse.Equal(quiet) {
			t.Fatalf("%s got %d and moved the last use by %v", name, w.Code, h.lastUse.Sub(quiet))
		}
	}
	if w := post(h, agentService+"QueryTurn"); w.Code != 200 || h.lastUse.Equal(quiet) {
		t.Fatalf("a query got %d and left the last use alone", w.Code)
	}
}

func TestLaunchWaitsForPreviousShutdown(t *testing.T) {
	entered, release := make(chan struct{}), make(chan struct{})
	h := &host{ctx: t.Context(), state: "STATE_STOPPED"}
	h.launch = func(ctx context.Context, ready func(*httputil.ReverseProxy)) error {
		ready(proxy("", nil))
		<-ctx.Done()
		select {
		case <-entered:
		default:
			close(entered)
			<-release
		}
		return nil
	}
	if !h.start(t.Context()) {
		t.Fatal("start")
	}
	go h.stop()
	<-entered
	ctx, cancel := context.WithTimeout(t.Context(), 20*time.Millisecond)
	defer cancel()
	if h.start(ctx) || ctx.Err() == nil {
		t.Error("caller did not wait for shutdown")
	}
	close(release)
	if !h.start(t.Context()) {
		t.Fatal("did not start fresh VM")
	}
	h.stop()
}
