//go:build darwin && arm64

package main

/*
#cgo LDFLAGS: -framework CFNetwork -framework Security
#include <stdlib.h>
int proxyConfigured(void);
char *copyProxyRoute(const char *);
char *copyTrustedRoots(void);
*/
import "C"

import (
	"bytes"
	"crypto/x509"
	"encoding/pem"
	"errors"
	"net/url"
	"strings"
	"unsafe"
)

func systemProxy(target *url.URL) ([]*url.URL, error) {
	raw := C.CString(target.String())
	defer C.free(unsafe.Pointer(raw))
	route := C.copyProxyRoute(raw)
	if route == nil {
		return nil, errors.New("cannot resolve Mac system proxy")
	}
	defer C.free(unsafe.Pointer(route))
	return parseRoutes(C.GoString(route))
}

func parseRoutes(value string) ([]*url.URL, error) {
	var routes []*url.URL
	for _, entry := range strings.Split(value, "\n") {
		if entry == "DIRECT" {
			routes = append(routes, nil)
			continue
		}
		u, err := url.Parse(entry)
		if err != nil || u.Hostname() == "" || u.Port() == "" {
			return nil, errors.New("invalid Mac system proxy")
		}
		routes = append(routes, u)
	}
	return routes, nil
}

func trustedRoots() (string, error) {
	value := C.copyTrustedRoots()
	if value == nil {
		return "", errors.New("cannot read Mac TLS trust settings")
	}
	defer C.free(unsafe.Pointer(value))
	return rootBundle([]byte(C.GoString(value))), nil
}

// Explicit trust in a single server certificate must never grant CA authority.
func rootBundle(data []byte) string {
	var roots bytes.Buffer
	for {
		block, rest := pem.Decode(data)
		if block == nil {
			return roots.String()
		}
		data = rest
		cert, err := x509.ParseCertificate(block.Bytes)
		if err == nil && cert.IsCA && bytes.Equal(cert.RawIssuer, cert.RawSubject) {
			pem.Encode(&roots, block)
		}
	}
}

func proxyConfigured() bool { return C.proxyConfigured() != 0 }
