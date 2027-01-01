//go:build darwin && arm64

package main

import (
	"context"
	"encoding/binary"
	"encoding/json"
	"errors"
	"io"
	"net"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"sync/atomic"
	"time"
)

const (
	hostDialPort        = 17837
	hostDialMaxControl  = 16 * 1024
	hostDialMaxCarriers = 16
)

type hostDial struct {
	executable string
	writes     *atomic.Int32
	slots      chan struct{}
}

func newHostDial(executable string, writes *atomic.Int32) *hostDial {
	return &hostDial{
		executable: executable,
		writes:     writes,
		slots:      make(chan struct{}, hostDialMaxCarriers),
	}
}

func (d *hostDial) serve(ctx context.Context, listener net.Listener) {
	for {
		guest, err := listener.Accept()
		if err != nil {
			if ctx.Err() == nil && !errors.Is(err, net.ErrClosed) {
				vmFailure("dial_accept", err)
			}
			return
		}
		go d.handle(ctx, guest)
	}
}

func (d *hostDial) handle(ctx context.Context, guest net.Conn) {
	defer guest.Close()
	reply := func(v any) error {
		_ = guest.SetWriteDeadline(time.Now().Add(5 * time.Second))
		err := writeDialControl(guest, v)
		_ = guest.SetWriteDeadline(time.Time{})
		return err
	}
	select {
	case d.slots <- struct{}{}:
		defer func() { <-d.slots }()
	default:
		_ = reply(map[string]string{"code": "capacity"})
		return
	}

	_ = guest.SetReadDeadline(time.Now().Add(10 * time.Second))
	var req struct {
		RelayURL string `json:"relay_url"`
	}
	if err := readDialControl(guest, &req); err != nil {
		return
	}
	_ = guest.SetReadDeadline(time.Time{})
	if !validRelayURL(req.RelayURL) {
		_ = reply(map[string]string{"code": "invalid_request"})
		return
	}

	child, err := startDialHelper(ctx, d.executable, req.RelayURL)
	if err != nil {
		_ = reply(map[string]string{"code": "unavailable"})
		return
	}
	defer child.close()

	if err := reply(map[string]string{"code": "ok", "endpoint_id": child.endpointID}); err != nil {
		return
	}

	uds, err := (&net.Dialer{Timeout: 5 * time.Second}).DialContext(ctx, "unix", child.socket)
	if err != nil {
		return
	}
	defer uds.Close()

	stop := context.AfterFunc(ctx, func() {
		guest.Close()
		uds.Close()
	})
	defer stop()

	done := make(chan struct{})
	go func() {
		_, _ = io.Copy(workspaceWriter{uds, d.writes}, guest)
		uds.Close()
		close(done)
	}()
	_, _ = io.Copy(workspaceWriter{guest, d.writes}, uds)
	guest.Close()
	<-done
}

func validRelayURL(raw string) bool {
	u, err := url.Parse(raw)
	return err == nil && u.Scheme == "https" && u.Host != "" && u.User == nil
}

type dialHelper struct {
	cmd        *exec.Cmd
	input      io.WriteCloser
	output     io.ReadCloser
	dir        string
	socket     string
	endpointID string
	done       chan struct{}
}

func startDialHelper(ctx context.Context, executable, relayURL string) (*dialHelper, error) {
	dir, err := os.MkdirTemp("/tmp", "dokod-host-dial-")
	if err != nil {
		return nil, err
	}
	h := &dialHelper{
		cmd:    exec.Command(executable),
		dir:    dir,
		socket: filepath.Join(dir, "dial.sock"),
		done:   make(chan struct{}),
	}
	h.cmd.Stderr = io.Discard
	started := false
	defer func() {
		if !started {
			if h.input != nil {
				_ = h.input.Close()
			}
			if h.output != nil {
				_ = h.output.Close()
			}
			_ = os.RemoveAll(dir)
		}
	}()
	if h.input, err = h.cmd.StdinPipe(); err != nil {
		return nil, err
	}
	if h.output, err = h.cmd.StdoutPipe(); err != nil {
		return nil, err
	}
	if err = h.cmd.Start(); err != nil {
		return nil, err
	}
	started = true
	go func() {
		_ = h.cmd.Wait()
		close(h.done)
	}()

	type readyReply struct {
		Code       string `json:"code"`
		EndpointID string `json:"endpoint_id"`
	}
	type result struct {
		reply readyReply
		err   error
	}
	initReq := map[string]any{
		"relay_url": relayURL,
		"endpoint":  map[string]any{"mode": "dial", "socket": h.socket},
	}
	ch := make(chan result, 1)
	go func() {
		var reply readyReply
		err := writeDialControl(h.input, initReq)
		if err == nil {
			err = readDialControl(h.output, &reply)
		}
		if err == nil && (reply.Code != "ok" || reply.EndpointID == "") {
			err = errors.New("dial helper rejected startup")
		}
		ch <- result{reply, err}
	}()
	timer := time.NewTimer(20 * time.Second)
	defer timer.Stop()
	select {
	case r := <-ch:
		if r.err != nil {
			h.close()
			return nil, r.err
		}
		h.endpointID = r.reply.EndpointID
	case <-ctx.Done():
		h.close()
		<-ch
		return nil, ctx.Err()
	case <-timer.C:
		h.close()
		<-ch
		return nil, errors.New("dial helper startup timeout")
	}

	go io.Copy(io.Discard, h.output)
	return h, nil
}

func (h *dialHelper) close() {
	_ = h.input.Close()
	timer := time.NewTimer(5 * time.Second)
	defer timer.Stop()
	select {
	case <-h.done:
	case <-timer.C:
		_ = h.cmd.Process.Kill()
		<-h.done
	}
	_ = h.output.Close()
	_ = os.RemoveAll(h.dir)
}

func writeDialControl(w io.Writer, value any) error {
	b, err := json.Marshal(value)
	if err != nil {
		return err
	}
	if len(b) == 0 || len(b) > hostDialMaxControl {
		return errors.New("invalid control frame size")
	}
	var hdr [4]byte
	binary.BigEndian.PutUint32(hdr[:], uint32(len(b)))
	if _, err = w.Write(hdr[:]); err != nil {
		return err
	}
	_, err = w.Write(b)
	return err
}

func readDialControl(r io.Reader, value any) error {
	var hdr [4]byte
	if _, err := io.ReadFull(r, hdr[:]); err != nil {
		return err
	}
	size := binary.BigEndian.Uint32(hdr[:])
	if size == 0 || size > hostDialMaxControl {
		return errors.New("invalid control frame size")
	}
	b := make([]byte, size)
	if _, err := io.ReadFull(r, b); err != nil {
		return err
	}
	return json.Unmarshal(b, value)
}
