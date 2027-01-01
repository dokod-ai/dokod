//go:build darwin && arm64

package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net"
	"net/http"
	"net/http/httputil"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/Code-Hex/vz/v3"
)

const (
	vmService    = "/dokod.agentvm.v1.AgentVM/"
	agentService = "/dokod.agent.v1.AgentService/"
	terminal     = "/_internal/account/terminal"
)

type node struct {
	BootURL     string `json:"bootURL"`
	Credential  string `json:"credential"`
	GatewayPort uint16 `json:"gatewayPort"`
}

func (n node) boot(ctx context.Context) (json.RawMessage, string, error) {
	req, err := http.NewRequestWithContext(ctx, "GET", n.BootURL, nil)
	if err != nil {
		return nil, "", vmFailure("boot_config", err)
	}
	req.Header.Set("X-Dokod-Node-Credential", n.Credential)
	client := http.Client{Transport: macHTTP{}, Timeout: 15 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	res, err := client.Do(req)
	if err != nil {
		return nil, "", vmFailure("boot_config", err)
	}
	defer res.Body.Close()
	var reply struct {
		Code string
		Data json.RawMessage
	}
	var cfg struct {
		Key string `json:"control_key"`
	}
	if res.StatusCode != 200 || json.NewDecoder(res.Body).Decode(&reply) != nil || reply.Code != "OK" || json.Unmarshal(reply.Data, &cfg) != nil || cfg.Key == "" {
		return nil, "", vmFailure("boot_config", errors.New("Agent boot configuration unavailable"), "http_status", res.StatusCode, "code", reply.Code)
	}
	return reply.Data, cfg.Key, nil
}

func proxy(key string, dial func(context.Context, string, string) (net.Conn, error)) *httputil.ReverseProxy {
	return &httputil.ReverseProxy{
		Transport: &http.Transport{DialContext: dial},
		Rewrite: func(p *httputil.ProxyRequest) {
			p.Out.URL.Scheme = "http"
			p.Out.URL.Host = "localhost"
			p.Out.Header.Set("Authorization", "Bearer "+key)
		},
		ErrorHandler: func(w http.ResponseWriter, req *http.Request, err error) {
			vmFailure("proxy", err, "method", rpcMethod(req.URL.Path), "state", "STATE_RUNNING")
			unavailable(w)
		},
	}
}

type run struct {
	ready, done chan struct{}
	cancel      context.CancelFunc
	agent       *httputil.ReverseProxy
	stopReason  string
	facts       *runFacts
}

type host struct {
	version             string
	ctx                 context.Context
	launch              func(context.Context, func(*httputil.ReverseProxy)) error
	inflight            int
	lastUse, lastSample time.Time
	mu                  sync.Mutex
	vm                  *run
	state               string
}

const (
	idleWindow       = 10 * time.Minute
	activityInterval = 15 * time.Second
)

// Only positive idle observations count. A missing observation, a pending
// operation or a login terminal breaks the entire idle window.
func (h *host) activity(now time.Time, busy bool) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.state != "STATE_RUNNING" {
		return
	}
	if busy || h.inflight > 0 || now.Sub(h.lastSample) > 2*activityInterval {
		h.lastUse = now
	}
	h.lastSample = now
	if now.Sub(h.lastUse) >= idleWindow {
		h.state = "STATE_STOPPING"
		h.vm.stopReason = "idle"
		h.vm.cancel()
	}
}

// A startup belongs to the host. Each caller can stop waiting independently.
func (h *host) start(ctx context.Context) bool {
	for {
		h.mu.Lock()
		if ctx.Err() != nil || h.ctx.Err() != nil {
			h.mu.Unlock()
			return false
		}
		r := h.vm
		if r != nil && h.state == "STATE_STOPPING" {
			h.mu.Unlock()
			select {
			case <-r.done:
				continue
			case <-ctx.Done():
				return false
			}
		}
		if r == nil {
			active, cancel := context.WithCancel(h.ctx)
			r = &run{ready: make(chan struct{}), done: make(chan struct{}), cancel: cancel}
			h.vm = r
			h.state = "STATE_STARTING"
			go h.run(active, r)
		}
		h.lastUse = time.Now()
		h.mu.Unlock()
		select {
		case <-r.ready:
			return true
		case <-r.done:
			return false
		case <-ctx.Done():
			return false
		}
	}
}

func (h *host) run(active context.Context, r *run) {
	defer r.cancel()
	started := time.Now()
	r.facts = &runFacts{ends: []time.Time{started}}
	// The guest still holds its memory when it is asked to stop.
	defer context.AfterFunc(active, r.facts.readMemory)()
	slog.Info("vm.starting", "version", h.version)
	err := h.launch(active, func(p *httputil.ReverseProxy) {
		h.mu.Lock()
		defer h.mu.Unlock()
		if active.Err() != nil {
			return
		}
		r.agent = p
		h.lastUse = time.Now()
		h.lastSample = h.lastUse
		h.state = "STATE_RUNNING"
		r.facts.stepDone()
		slog.Info("vm.ready", append([]any{"duration_ms", elapsed(started)}, r.facts.steps()...)...)
		close(r.ready)
	})
	h.mu.Lock()
	defer h.mu.Unlock()
	if r.agent != nil {
		r.agent.Transport.(*http.Transport).CloseIdleConnections()
	}
	h.vm = nil
	h.state = "STATE_STOPPED"
	if err != nil && active.Err() == nil {
		h.state = "STATE_FAILED"
		r.stopReason = "failure"
	}
	if r.stopReason == "" {
		r.stopReason = "shutdown"
	}
	fields := []any{"cause", r.stopReason, "duration_ms", elapsed(started), "inflight", h.inflight}
	if r.agent != nil {
		fields = append(fields, r.facts.stopped()...)
	} else if r.stopReason == "failure" {
		fields = append(fields, r.facts.failed()...)
	}
	slog.Info("vm.stopped", append(fields, diagnosticError(err)...)...)
	close(r.done)
}

func (h *host) stop() {
	h.mu.Lock()
	r := h.vm
	if r != nil {
		h.state = "STATE_STOPPING"
		r.cancel()
	}
	h.mu.Unlock()
	if r != nil {
		<-r.done
	}
}

func rpcMethod(path string) string {
	if path == terminal {
		return "Terminal"
	}
	return filepath.Base(path)
}

func unavailableRPC(w http.ResponseWriter, req *http.Request, started time.Time, state string) {
	slog.Warn("vm.unavailable", "state", state, "method", rpcMethod(req.URL.Path), "duration_ms", elapsed(started))
	unavailable(w)
}

func unavailable(w http.ResponseWriter) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(503)
	fmt.Fprint(w, `{"code":"unavailable","message":"Agent VM is unavailable"}`)
}

// Computer reachability is independent of the VM. Only an operation
// requiring execution or explicit prewarm pays for cold start. Reads,
// cancellation, warm compaction, private fork questions and terminal
// attachments use the current instance only.
func startsVM(path string) bool {
	switch path {
	case vmService + "Prewarm", agentService + "InstallAgent", agentService + "UninstallAgent",
		agentService + "UpgradeAgent", agentService + "SetUpgradeChannel", agentService + "StartLogin",
		agentService + "Logout", agentService + "StartTurn", agentService + "ForkSession":
		return true
	}
	return false
}

// Background requests neither restart the idle window nor hold the VM past its end.
func countsAsUse(path string) bool {
	return path != agentService+"AnswerInFork" && path != agentService+"AlignExtensions"
}

func (h *host) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	if r.Method != "POST" && !(r.Method == "GET" && r.URL.Path == terminal) {
		http.NotFound(w, r)
		return
	}
	started := time.Now()
	if startsVM(r.URL.Path) {
		ctx := r.Context()
		if ms, err := strconv.Atoi(r.Header.Get("Connect-Timeout-Ms")); err == nil {
			var cancel context.CancelFunc
			ctx, cancel = context.WithTimeout(ctx, time.Duration(ms)*time.Millisecond)
			defer cancel()
		}
		if !h.start(ctx) || ctx.Err() != nil {
			h.mu.Lock()
			state := h.state
			h.mu.Unlock()
			unavailableRPC(w, r, started, state)
			return
		}
		if deadline, ok := ctx.Deadline(); ok {
			r.Header.Set("Connect-Timeout-Ms", strconv.FormatInt(max(1, time.Until(deadline).Milliseconds()), 10))
		}
		r = r.WithContext(ctx)
	}
	switch r.URL.Path {
	case vmService + "Status":
		h.mu.Lock()
		state := h.state
		h.mu.Unlock()
		reply := map[string]string{"state": state}
		if state == "STATE_FAILED" {
			reply["failureReason"] = "Agent VM unavailable"
		}
		json.NewEncoder(w).Encode(reply)
	case vmService + "Prewarm":
		fmt.Fprint(w, "{}")
	default:
		if !strings.HasPrefix(r.URL.Path, agentService) && r.URL.Path != terminal {
			http.NotFound(w, r)
			return
		}
		h.mu.Lock()
		state := h.state
		var p *httputil.ReverseProxy
		if h.vm != nil && h.state == "STATE_RUNNING" {
			p = h.vm.agent
			if countsAsUse(r.URL.Path) {
				h.inflight++
				defer func() {
					h.mu.Lock()
					h.inflight--
					h.lastUse = time.Now()
					h.mu.Unlock()
				}()
			}
		}
		h.mu.Unlock()
		if p == nil {
			unavailableRPC(w, r, started, state)
			return
		}
		p.ServeHTTP(w, r)
	}
}

func serve(ctx context.Context, socket, image, data, tunnel string) error {
	var n node
	in := json.NewDecoder(os.Stdin)
	if in.Decode(&n) != nil || n.Credential == "" || n.BootURL == "" {
		return errors.New("expected node configuration")
	}
	l, err := net.Listen("unix", socket)
	if err != nil {
		return err
	}
	defer l.Close()
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	// The daemon keeps stdin open for the lifetime of this account.
	var gateway workspaceGateway
	gateway.port.Store(uint32(n.GatewayPort))
	go func() {
		defer cancel()
		var change struct {
			GatewayPort uint16 `json:"gatewayPort"`
		}
		for {
			if err := in.Decode(&change); err != nil {
				if ctx.Err() == nil {
					vmFailure("daemon_input", err)
				}
				return
			}
			gateway.port.Store(uint32(change.GatewayPort))
		}
	}()
	h := &host{ctx: ctx, state: "STATE_STOPPED", version: filepath.Base(image)}
	gateway.activity = h.activity
	h.launch = func(active context.Context, ready func(*httputil.ReverseProxy)) error {
		boot, key, err := n.boot(active)
		if err != nil {
			return err
		}
		// This runs inside h.run, which owns h.vm until it returns.
		return start(active, image, data, tunnel, boot, &gateway, h.vm.facts, func(device *vz.VirtioSocketDevice) {
			ready(proxy(key, func(context.Context, string, string) (net.Conn, error) { return device.Connect(17834) }))
		})
	}
	defer h.stop()
	srv := &http.Server{Handler: h}
	go func() { <-ctx.Done(); srv.Close() }()
	if err := srv.Serve(l); !errors.Is(err, http.ErrServerClosed) {
		return err
	}
	return nil
}
