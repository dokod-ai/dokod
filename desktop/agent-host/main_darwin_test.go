//go:build darwin && arm64

package main

import (
	"encoding/json"
	"fmt"
	"net"
	"os"
	"path/filepath"
	"testing"
)

func TestVMResources(t *testing.T) {
	const gib = 1 << 30
	for _, tc := range []struct {
		cores      int
		ram        uint64
		wantCPUs   uint
		wantMemory uint64
	}{
		{4, 8 * gib, 4, 4 * gib},
		{2, 8 * gib, 2, 4 * gib},
		{2, 32 * gib, 2, 4 * gib},
		{8, 6 * gib, 4, 3 * gib},
		{8, 12 * gib, 4, 4 * gib},
		{8, 16 * gib, 4, 8 * gib},
		{10, 16 * gib, 4, 8 * gib},
		{11, 18 * gib, 4, 8 * gib},
		{12, 24 * gib, 4, 8 * gib},
		{16, 24 * gib, 8, 8 * gib},
		{8, 32 * gib, 4, 8 * gib},
		{14, 32 * gib, 4, 8 * gib},
		{15, 64 * gib, 4, 8 * gib},
		{16, 32 * gib, 8, 8 * gib},
		{16, 64 * gib, 8, 8 * gib},
		{24, 32 * gib, 8, 8 * gib},
	} {
		cpus, memory := vmResources(tc.cores, tc.ram)
		if cpus != tc.wantCPUs || memory != tc.wantMemory {
			t.Errorf("vmResources(%d, %d) = (%d, %d), want (%d, %d)", tc.cores, tc.ram, cpus, memory, tc.wantCPUs, tc.wantMemory)
		}
	}
}

func TestAccountDiskPreserved(t *testing.T) {
	path := filepath.Join(t.TempDir(), "data.img")
	disk, err := openData(path)
	if err != nil {
		t.Fatal(err)
	}
	info, err := disk.Stat()
	if err != nil || info.Size() != 64<<30 || info.Mode().Perm() != 0600 {
		t.Fatal("invalid new data disk")
	}
	if _, err = disk.WriteAt([]byte("home"), 512); err != nil {
		t.Fatal(err)
	}
	disk.Close()
	disk, err = openData(path)
	if err != nil {
		t.Fatal(err)
	}
	defer disk.Close()
	b := make([]byte, 4)
	if _, err = disk.ReadAt(b, 512); err != nil || string(b) != "home" {
		t.Fatal("account data lost")
	}
	if err = os.Symlink(path, path+".link"); err != nil {
		t.Fatal(err)
	}
	if _, err = openData(path + ".link"); err == nil {
		t.Fatal("followed a symlink to an account disk")
	}
}

func TestBootExchange(t *testing.T) {
	host, guest := net.Pipe()
	defer host.Close()
	defer guest.Close()
	result := make(chan error, 1)
	go func() { result <- manage(host, json.RawMessage(`{"computer_id":"mac"}`), true, &runFacts{}) }()
	fmt.Fprintln(guest, `{"type":"booted"}`)
	var reply struct {
		Type     string
		UnixMS   int64 `json:"unix_ms"`
		Boot     map[string]string
		HostDial bool `json:"host_dial"`
	}
	if err := json.NewDecoder(guest).Decode(&reply); err != nil {
		t.Fatal(err)
	}
	if reply.Type != "config" || reply.Boot["computer_id"] != "mac" || reply.UnixMS == 0 || !reply.HostDial {
		t.Fatal("missing boot configuration")
	}
	fmt.Fprintln(guest, `{"type":"ready"}`)
	if err := <-result; err != nil {
		t.Fatal(err)
	}
}
