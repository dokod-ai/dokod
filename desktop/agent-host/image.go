package main

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"

	"github.com/klauspost/compress/zstd"
)

var errInterrupted = errors.New("Agent VM download interrupted")

type manifest struct {
	Arch       string `json:"arch"`
	Command    string `json:"kernel_cmdline"`
	Kernel     string `json:"kernel_sha256"`
	KernelZstd string `json:"kernel_zstd_sha256"`
	KernelXZ   string `json:"kernel_xz_sha256"`
	Initrd     string `json:"initrd_sha256"`
	InitrdZstd string `json:"initrd_zstd_sha256"`
	InitrdXZ   string `json:"initrd_xz_sha256"`
	Root       string `json:"root_sha256"`
	RootZstd   string `json:"root_zstd_sha256"`
	RootXZ     string `json:"root_xz_sha256"`
}

func readManifest(dir, pin string) (manifest, error) {
	var m manifest
	b, err := os.ReadFile(filepath.Join(dir, "manifest.json"))
	if err != nil {
		return m, err
	}
	if pin != "" && fmt.Sprintf("%x", sha256.Sum256(b)) != pin {
		return m, errors.New("Agent VM manifest checksum mismatch")
	}
	if err = json.Unmarshal(b, &m); err != nil || m.Arch != "arm64" || m.Command == "" || m.Kernel == "" || m.Root == "" || (m.Initrd == "") != (m.InitrdZstd == "" && m.InitrdXZ == "") {
		return m, errors.New("invalid arm64 Agent VM manifest")
	}
	return m, nil
}

// Count compressed input (including the manifest), before decompression.
// Bound the number of writes to the parent during a large transfer.
type imageProgress struct {
	out             io.Writer
	bytes, reported int64
}

func (p *imageProgress) Write(b []byte) (int, error) {
	p.bytes += int64(len(b))
	if p.bytes-p.reported >= 256<<10 {
		p.report()
	}
	return len(b), nil
}

func (p *imageProgress) report() {
	fmt.Fprintln(p.out, p.bytes)
	p.reported = p.bytes
}

// Cache the complete image in one rename. Only the manifest pin comes from
// the client. A failed transfer leaves the installed version untouched.
func install(ctx context.Context, dir, base, pin string, output io.Writer) error {
	if pin == "" {
		return errors.New("an image download requires the pinned manifest SHA-256")
	}
	if _, err := readManifest(dir, pin); !os.IsNotExist(err) {
		return err
	}
	parent := filepath.Dir(dir)
	if err := os.MkdirAll(parent, 0700); err != nil {
		return err
	}
	temp, err := os.MkdirTemp(parent, ".download-*")
	if err != nil {
		return err
	}
	defer os.RemoveAll(temp)
	// Preview builds carry the same compressed layers inside the signed app.
	open := func(name string) (io.ReadCloser, error) {
		if filepath.IsAbs(base) {
			return os.Open(filepath.Join(base, name))
		}
		req, err := http.NewRequestWithContext(ctx, "GET", strings.TrimRight(base, "/")+"/"+name, nil)
		if err != nil {
			return nil, err
		}
		res, err := http.DefaultClient.Do(req)
		if err != nil {
			return nil, err
		}
		if res.StatusCode == http.StatusOK {
			return res.Body, nil
		}
		res.Body.Close()
		if res.StatusCode == 408 || res.StatusCode == 429 || res.StatusCode >= 500 {
			return nil, errInterrupted
		}
		return nil, fmt.Errorf("%s: HTTP %d", name, res.StatusCode)
	}
	progress := &imageProgress{out: output}
	// Images are published with xz layers. Older ones carry zstd.
	get := func(name, xz, zst, raw string) error {
		layer, compressed := name, ""
		if xz != "" {
			layer, compressed = name+".xz", xz
		} else if zst != "" {
			layer, compressed = name+".zst", zst
		}
		body, err := open(layer)
		if err != nil {
			return err
		}
		defer body.Close()
		file, err := os.OpenFile(filepath.Join(temp, name), os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0600)
		if err != nil {
			return err
		}
		input, digest := sha256.New(), sha256.New()
		var r io.Reader = io.TeeReader(body, io.MultiWriter(input, progress))
		if xz != "" {
			reader, err := newXZReader(r)
			if err != nil {
				file.Close()
				return err
			}
			defer reader.Close()
			r = reader
		} else if zst != "" {
			reader, err := zstd.NewReader(r)
			if err != nil {
				file.Close()
				return err
			}
			defer reader.Close()
			r = reader
		}
		_, err = io.Copy(io.MultiWriter(file, digest), r)
		closeErr := file.Close()
		if err != nil {
			return err
		}
		if closeErr != nil {
			return closeErr
		}
		if hex.EncodeToString(digest.Sum(nil)) != raw || (compressed != "" && hex.EncodeToString(input.Sum(nil)) != compressed) {
			return fmt.Errorf("%s checksum mismatch", name)
		}
		fmt.Fprintln(os.Stderr, "verified", name)
		return nil
	}
	if err = get("manifest.json", "", "", pin); err != nil {
		return err
	}
	m, err := readManifest(temp, "")
	if err != nil {
		return err
	}
	if m.KernelXZ+m.KernelZstd == "" || m.RootXZ+m.RootZstd == "" {
		return errors.New("missing compressed image checksums")
	}
	if err = get("vmlinuz", m.KernelXZ, m.KernelZstd, m.Kernel); err != nil {
		return err
	}
	if m.Initrd != "" {
		if err = get("initrd", m.InitrdXZ, m.InitrdZstd, m.Initrd); err != nil {
			return err
		}
	}
	if err = get("root.img", m.RootXZ, m.RootZstd, m.Root); err != nil {
		return err
	}
	progress.report()
	return os.Rename(temp, dir)
}
