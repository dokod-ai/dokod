//go:build darwin && arm64

package main

import (
	"bufio"
	"context"
	"crypto/tls"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

func TestWebPortProtocol(t *testing.T) {
	for data, want := range map[string]string{
		"SSH-2.0-test\r\n":            "",
		"PING\r\n":                    "",
		"\x00\x01":                    "",
		"GET / HTTP/1.1\r\n":          "http",
		"POST / HTTP/1.1\r\n":         "http",
		"PROPFIND /repo HTTP/1.1\r\n": "http",
		"GET status\r\n":              "",
	} {
		if scheme, _, err := webProtocol(strings.NewReader(data)); err != nil || scheme != want {
			t.Fatalf("%q routed as %q: %v", data, scheme, err)
		}
	}
	for _, test := range []struct {
		offers []string
		want   string
	}{{nil, "https"}, {[]string{"h2", "http/1.1"}, "https"}, {[]string{"mqtt"}, ""}} {
		a, b := net.Pipe()
		a.SetDeadline(time.Now().Add(2 * time.Second))
		go func() {
			defer a.Close()
			tls.Client(a, &tls.Config{ServerName: "model.invalid", NextProtos: test.offers}).Handshake()
		}()
		scheme, name, err := webProtocol(b)
		b.Close()
		if err != nil || scheme != test.want || scheme == "https" && name != "model.invalid" {
			t.Fatalf("ALPN %v routed as %q %q: %v", test.offers, scheme, name, err)
		}
	}
	if _, _, err := webProtocol(strings.NewReader("\x16\x03")); err == nil {
		t.Fatal("truncated hello allowed to connect directly")
	}
}

func TestGuestProxy(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == "CONNECT" {
			w.WriteHeader(407)
			return
		}
		fmt.Fprint(w, r.URL.String())
	}))
	defer upstream.Close()
	route, _ := url.Parse(upstream.URL)
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer l.Close()
	go serveHTTP(l, func(target *url.URL) ([]*url.URL, error) {
		if target.Hostname() == "pac.invalid" {
			return nil, errors.New("PAC unavailable")
		}
		return []*url.URL{route}, nil
	})
	for _, test := range []struct {
		request, host string
		status        int
	}{
		{"GET http://model.invalid/x?q=1", "model.invalid", 200},
		{"GET /x?q=1", "model.invalid", 200},
		{"CONNECT model.invalid:443", "model.invalid:443", 502},
		{"CONNECT pac.invalid:443", "pac.invalid:443", 502},
		{"CONNECT 127.0.0.1:17833", "127.0.0.1:17833", 502},
	} {
		c, err := net.Dial("tcp", l.Addr().String())
		if err != nil {
			t.Fatal(err)
		}
		c.SetDeadline(time.Now().Add(2 * time.Second))
		fmt.Fprintf(c, "%s HTTP/1.1\r\nHost: %s\r\nConnection: close\r\n\r\n", test.request, test.host)
		res, err := http.ReadResponse(bufio.NewReader(c), nil)
		if err != nil {
			t.Fatal(err)
		}
		body, _ := io.ReadAll(res.Body)
		res.Body.Close()
		c.Close()
		if res.StatusCode != test.status || test.status == 200 && string(body) != "http://model.invalid/x?q=1" {
			t.Fatalf("%s got %d %s", test.request, res.StatusCode, body)
		}
	}
}

func TestGuestDirectCannotDialMacLoopback(t *testing.T) {
	l, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer l.Close()
	addr := fmt.Sprintf("localhost:%d", l.Addr().(*net.TCPAddr).Port)
	if c, err := tunnel(context.Background(), func(*url.URL) ([]*url.URL, error) { return []*url.URL{nil}, nil }, addr, addr); err == nil {
		c.Close()
		t.Fatal("connected to Mac localhost")
	}
}

func TestProxyAlternativesBeforeConnectOnly(t *testing.T) {
	dead, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	dead.Close()
	var attempts atomic.Int32
	refused := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		attempts.Add(1)
		w.WriteHeader(407)
	}))
	defer refused.Close()
	first, _ := url.Parse("http://" + dead.Addr().String())
	second, _ := url.Parse(refused.URL)
	_, err = tunnel(t.Context(), func(*url.URL) ([]*url.URL, error) { return []*url.URL{first, second, nil, second}, nil }, "model.invalid:443", "model.invalid:443")
	if err == nil || attempts.Load() != 1 {
		t.Fatalf("auth refusal should end fallback: %v, %d", err, attempts.Load())
	}
}

func TestHTTPRouteOrderAndSingleDelivery(t *testing.T) {
	// Use the socket peer and the wire request form to identify the route.
	var directHits, proxyHits atomic.Int32
	origin := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		directHits.Add(1)
		if r.URL.IsAbs() {
			t.Error("direct request used proxy form")
		}
		if r.URL.Path == "/lost" {
			conn, _, _ := w.(http.Hijacker).Hijack()
			conn.Close()
			return
		}
		w.WriteHeader(204)
	}))
	defer origin.Close()
	proxy := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		proxyHits.Add(1)
		if !r.URL.IsAbs() {
			t.Error("proxy received origin form")
		}
		w.WriteHeader(407)
	}))
	defer proxy.Close()
	dead := httptest.NewServer(nil)
	dead.Close()
	for _, tc := range []struct {
		routes, path, destination string
		code                      int
	}{
		{dead.URL, "/", "", 0},
		{dead.URL + "\nDIRECT\n" + proxy.URL, "/", "", 204},
		{dead.URL + "\nDIRECT", "/", origin.Listener.Addr().String(), 204},
		{dead.URL + "\n" + proxy.URL + "\nDIRECT", "/", "", 407},
		{"DIRECT\n" + proxy.URL, "/lost", "", 0},
	} {
		routes, err := parseRoutes(tc.routes)
		if err != nil {
			t.Fatal(err)
		}
		target := origin.URL
		if tc.destination != "" {
			target = "http://original.invalid"
		}
		r, _ := http.NewRequestWithContext(t.Context(), "POST", target+tc.path, strings.NewReader("once"))
		res, err := sendHTTP(r, routes, tc.destination, &net.Dialer{Timeout: time.Second})
		if err != nil {
			if tc.code != 0 {
				t.Errorf("%+v: %v", tc, err)
			}
			continue
		}
		res.Body.Close()
		if res.StatusCode != tc.code {
			t.Errorf("%+v got %d", tc, res.StatusCode)
		}
	}
	if directHits.Load() != 3 || proxyHits.Load() != 1 {
		t.Fatalf("direct %d, proxy %d", directHits.Load(), proxyHits.Load())
	}
}
