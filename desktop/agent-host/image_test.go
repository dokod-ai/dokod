package main

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/klauspost/compress/zstd"
)

func TestImageInstall(t *testing.T) {
	enc, err := zstd.NewWriter(nil)
	if err != nil {
		t.Fatal(err)
	}
	defer enc.Close()
	// testdata/disk.img.xz is `xz -9` of the same bytes.
	raw := bytes.Repeat([]byte("disk"), 1<<20)
	packed, err := os.ReadFile("testdata/disk.img.xz")
	if err != nil {
		t.Fatal(err)
	}
	t.Run("zst", func(t *testing.T) {
		layer := enc.EncodeAll(raw, nil)
		testImageInstall(t, ".zst", raw, layer, manifest{KernelZstd: sha(layer), RootZstd: sha(layer)})
	})
	t.Run("xz", func(t *testing.T) {
		testImageInstall(t, ".xz", raw, packed, manifest{KernelXZ: sha(packed), InitrdXZ: sha(packed), Initrd: sha(raw), RootXZ: sha(packed)})
	})
}

func sha(b []byte) string { return fmt.Sprintf("%x", sha256.Sum256(b)) }

func testImageInstall(t *testing.T, suffix string, raw, layer []byte, m manifest) {
	m.Arch, m.Command, m.Kernel, m.Root = "arm64", "root=/dev/vda", sha(raw), sha(raw)
	data, err := json.Marshal(m)
	if err != nil {
		t.Fatal(err)
	}
	layers := int64(2)
	if m.Initrd != "" {
		layers++
	}
	corrupt := true
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/manifest.json":
			w.Write(data)
		case "/root.img" + suffix:
			if corrupt {
				w.Write([]byte("incomplete"))
				return
			}
			w.Write(layer)
		case "/vmlinuz" + suffix, "/initrd" + suffix:
			w.Write(layer)
		default:
			t.Errorf("unexpected request %s", r.URL.Path)
			http.NotFound(w, r)
		}
	}))
	defer server.Close()
	dir := filepath.Join(t.TempDir(), "version")
	for _, pin := range []string{"", sha(nil), sha(data)} {
		if err = install(t.Context(), dir, server.URL, pin, io.Discard); err == nil {
			t.Fatal("installed unverified image")
		}
		if _, err = os.Stat(dir); !os.IsNotExist(err) {
			t.Fatal("failed download left a partial image")
		}
	}
	corrupt = false
	var counts bytes.Buffer
	if err = install(t.Context(), dir, server.URL, sha(data), &counts); err != nil {
		t.Fatal(err)
	}
	if got := strings.Fields(counts.String()); len(got) == 0 || got[len(got)-1] != fmt.Sprint(int64(len(data))+layers*int64(len(layer))) {
		t.Fatalf("expected compressed bytes including manifest, got %q", counts.String())
	}
	counts.Reset()
	server.Close()
	if err = install(context.Background(), dir, server.URL, sha(data), &counts); err != nil {
		t.Fatal(err)
	}
	if counts.Len() != 0 {
		t.Fatal("cache hit reported downloaded bytes")
	}
	disk, err := os.ReadFile(filepath.Join(dir, "root.img"))
	if err != nil || !bytes.Equal(disk, raw) {
		t.Fatal("wrong cached root disk")
	}
}

func TestXZReaderRejectsDamagedData(t *testing.T) {
	packed, err := os.ReadFile("testdata/disk.img.xz")
	if err != nil {
		t.Fatal(err)
	}
	flipped := bytes.Clone(packed)
	flipped[len(flipped)/2] ^= 0xff
	for name, data := range map[string][]byte{
		"empty": nil, "not xz": []byte("incomplete"), "truncated": packed[:len(packed)/2], "flipped": flipped,
	} {
		reader, err := newXZReader(bytes.NewReader(data))
		if err != nil {
			t.Fatal(err)
		}
		if _, err = io.Copy(io.Discard, reader); err == nil {
			t.Errorf("%s: accepted damaged data", name)
		}
		reader.Close()
	}
}
