//go:build darwin && arm64

package main

import (
	"bufio"
	"bytes"
	"context"
	"crypto/tls"
	"errors"
	"io"
	"net"
	"net/http"
	"net/http/httputil"
	"net/url"
	"slices"
	"strings"
	"syscall"
	"time"

	"github.com/inetaf/tcpproxy"
	xproxy "golang.org/x/net/proxy"
)

type proxyResolver func(*url.URL) ([]*url.URL, error)

func blockedIP(ip net.IP) bool {
	return ip.IsLoopback() || ip.IsUnspecified() || ip.IsLinkLocalUnicast() || ip.Equal(net.ParseIP(gateway))
}

// Check the resolved address on the actual socket. A Mac system proxy itself
// can be on loopback, but guest destinations cannot use the Mac's loopback.
var direct = net.Dialer{Timeout: 10 * time.Second, Control: func(_, address string, _ syscall.RawConn) error {
	host, _, err := net.SplitHostPort(address)
	if err != nil || blockedIP(net.ParseIP(host)) {
		return errors.New("local address")
	}
	return nil
}}

// Select the first reachable route before handing the request to HTTP or
// SOCKS. Once connected, even a lost response must not replay a command.
func dialRoute(ctx context.Context, routes []*url.URL, destination string, directDialer *net.Dialer) (net.Conn, *url.URL, error) {
	err := errors.New("no Mac proxy routes")
	for _, route := range routes {
		dialer, address := directDialer, destination
		if route != nil {
			dialer, address = &net.Dialer{Timeout: 10 * time.Second}, route.Host
		}
		var c net.Conn
		c, err = dialer.DialContext(ctx, "tcp", address)
		if err == nil {
			return c, route, nil
		}
		if ctx.Err() != nil {
			break
		}
	}
	return nil, nil, err
}

type connected struct{ net.Conn }

func (c connected) Dial(string, string) (net.Conn, error) { return c.Conn, nil }

func tunnel(ctx context.Context, resolve proxyResolver, host, destination string) (net.Conn, error) {
	target := &url.URL{Scheme: "https", Host: host}
	if blockedIP(net.ParseIP(target.Hostname())) {
		return nil, errors.New("local address")
	}
	routes, err := resolve(target)
	if err != nil {
		return nil, err
	}
	c, route, err := dialRoute(ctx, routes, destination, &direct)
	if err != nil || route == nil {
		return c, err
	}
	if route.Scheme == "socks5" {
		ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
		defer cancel()
		d, err := xproxy.SOCKS5("tcp", route.Host, nil, connected{c})
		if err != nil {
			c.Close()
			return nil, err
		}
		return d.(xproxy.ContextDialer).DialContext(ctx, "tcp", host)
	}
	c.SetDeadline(time.Now().Add(10 * time.Second))
	req := &http.Request{Method: "CONNECT", URL: &url.URL{Opaque: host}, Host: host}
	if err = req.Write(c); err == nil {
		var res *http.Response
		res, err = http.ReadResponse(bufio.NewReader(c), req)
		if err == nil && res.StatusCode == 200 {
			c.SetDeadline(time.Time{})
			return c, nil
		}
	}
	c.Close()
	return nil, errors.New("Mac proxy CONNECT failed")
}

// A direct transparent connection keeps the guest's original destination.
// Only the guest is restricted from connecting to the Mac's loopback.
type macHTTP struct {
	resolve     proxyResolver
	destination string
}

func (m macHTTP) RoundTrip(r *http.Request) (*http.Response, error) {
	resolve, dialer := m.resolve, &direct
	if resolve == nil {
		resolve, dialer = systemProxy, &net.Dialer{Timeout: 10 * time.Second}
	}
	routes, err := resolve(r.URL)
	if err != nil {
		if r.Body != nil {
			r.Body.Close()
		}
		return nil, err
	}
	return sendHTTP(r, routes, m.destination, dialer)
}

func sendHTTP(r *http.Request, routes []*url.URL, addr string, dialer *net.Dialer) (*http.Response, error) {
	if addr == "" {
		port := r.URL.Port()
		if port == "" {
			port = r.URL.Scheme
		}
		addr = net.JoinHostPort(r.URL.Hostname(), port)
	}
	c, route, err := dialRoute(r.Context(), routes, addr, dialer)
	if err != nil {
		if r.Body != nil {
			r.Body.Close()
		}
		return nil, err
	}
	tr := &http.Transport{DisableKeepAlives: true, Proxy: http.ProxyURL(route),
		DialContext: func(context.Context, string, string) (net.Conn, error) { return c, nil }}
	res, err := tr.RoundTrip(r)
	if err != nil {
		c.Close()
	}
	return res, err
}

func splice(src, dst net.Conn) {
	p := tcpproxy.DialProxy{DialContext: func(context.Context, string, string) (net.Conn, error) { return dst, nil }}
	p.HandleConn(src)
}

func serveHTTP(l net.Listener, resolve proxyResolver) {
	server := http.Server{ReadHeaderTimeout: 10 * time.Second, Handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == "CONNECT" {
			dst, err := tunnel(r.Context(), resolve, r.Host, r.Host)
			if err != nil {
				http.Error(w, "Mac proxy connection failed", 502)
				return
			}
			src, b, err := w.(http.Hijacker).Hijack()
			if err != nil {
				dst.Close()
				return
			}
			if _, err = io.WriteString(src, "HTTP/1.1 200 Connection Established\r\n\r\n"); err != nil {
				src.Close()
				dst.Close()
				return
			}
			peeked, _ := b.Reader.Peek(b.Reader.Buffered())
			splice(&tcpproxy.Conn{Conn: src, Peeked: peeked}, dst)
			return
		}
		originForm := r.URL.Scheme == ""
		if originForm {
			r.URL.Scheme = "http"
			r.URL.Host = r.Host
		}
		if r.URL.Scheme != "http" || blockedIP(net.ParseIP(r.URL.Hostname())) {
			http.Error(w, "Invalid HTTP destination", 400)
			return
		}
		// Re-evaluate per request, even over a keep-alive connection.
		tr := macHTTP{resolve: resolve}
		if originForm {
			tr.destination = r.Context().Value(http.LocalAddrContextKey).(net.Addr).String()
		}
		rp := httputil.ReverseProxy{Transport: tr, Rewrite: func(*httputil.ProxyRequest) {},
			ErrorHandler: func(w http.ResponseWriter, _ *http.Request, _ error) { http.Error(w, "HTTP connection failed", 502) }}
		rp.ServeHTTP(w, r)
	})}
	server.Serve(l)
}

// Only inbound guest data is inspected. crypto/tls parses the hello and
// stops before negotiation. The unchanged bytes go to the selected peer.
type helloReader struct {
	net.Conn
	io.Reader
}

func (c helloReader) Read(p []byte) (int, error) { return c.Reader.Read(p) }
func (helloReader) Write([]byte) (int, error)    { return 0, io.EOF }

// Inspect only the start of connections to the standard web ports. A binary
// protocol or SSH on port 443 still uses the original Mac TCP route.
func webProtocol(in io.Reader) (scheme, name string, err error) {
	br := bufio.NewReader(io.LimitReader(in, http.DefaultMaxHeaderBytes))
	first, err := br.Peek(1)
	if err != nil {
		return "", "", err
	}
	if first[0] == 0x16 {
		var hello *tls.ClientHelloInfo
		reader := helloReader{Reader: br}
		tls.Server(reader, &tls.Config{
			GetConfigForClient: func(h *tls.ClientHelloInfo) (*tls.Config, error) { hello = h; return nil, io.EOF },
		}).Handshake()
		if hello == nil || strings.ContainsAny(hello.ServerName, "\r\n /:@") {
			return "", "", errors.New("invalid client hello")
		}
		// HTTPS clients can omit ALPN. Only bypass the HTTP resolver when
		// the client explicitly offers other protocols exclusively.
		if len(hello.SupportedProtos) > 0 && !slices.Contains(hello.SupportedProtos, "h2") && !slices.Contains(hello.SupportedProtos, "http/1.1") {
			return "", "", nil
		}
		return "https", hello.ServerName, nil
	}
	// The HTTP version in the request line distinguishes WebDAV methods
	// such as PROPFIND from other protocols that also use "GET ".
	if first[0] <= ' ' || first[0] >= 0x7f {
		return "", "", nil
	}
	line, err := br.ReadString('\n')
	if err != nil {
		return "", "", err
	}
	_, tail, _ := strings.Cut(line, " ")
	_, version, _ := strings.Cut(tail, " ")
	if _, _, ok := http.ParseHTTPVersion(strings.TrimSpace(version)); ok {
		return "http", "", nil
	}
	return "", "", nil
}

func transparent(c net.Conn, resolve proxyResolver, plain chan<- net.Conn) {
	c.SetReadDeadline(time.Now().Add(10 * time.Second))
	var prefix bytes.Buffer
	scheme, name, err := webProtocol(io.TeeReader(c, &prefix))
	if err != nil {
		c.Close()
		return
	}
	c.SetReadDeadline(time.Time{})
	src := &tcpproxy.Conn{Conn: c, Peeked: prefix.Bytes()}
	dst := c.LocalAddr().String()
	var upstream net.Conn
	switch scheme {
	case "http":
		plain <- src
		return
	case "https":
		host := dst
		if name != "" {
			_, port, _ := net.SplitHostPort(dst)
			host = net.JoinHostPort(name, port)
		}
		upstream, err = tunnel(context.Background(), resolve, host, dst)
	default:
		upstream, err = direct.Dial("tcp", dst)
	}
	if err != nil {
		c.Close()
		return
	}
	splice(src, upstream)
}

type requests chan net.Conn

func (l requests) Accept() (net.Conn, error) { return <-l, nil }
func (l requests) Close() error              { return nil }
func (l requests) Addr() net.Addr            { return &net.TCPAddr{Port: 80} }
