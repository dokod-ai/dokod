//go:build darwin && arm64

// dokod-agent-host owns the Linux VM for one local Computer.
package main

import (
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"log/slog"
	"net"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"runtime"
	"syscall"
	"time"

	"github.com/Code-Hex/vz/v3"
	"golang.org/x/sys/unix"
)

func vmResources(hostCPUs int, hostMemory uint64) (uint, uint64) {
	// Keep Lima's baseline until 8 GiB fits in half of host memory. The size is a
	// ceiling: macOS backs guest pages only once the guest touches them.
	if hostMemory < 16<<30 || hostCPUs < 4 {
		return uint(min(hostCPUs, 4)), min(hostMemory/2, 4<<30)
	}
	if hostCPUs >= 16 {
		return 8, 8 << 30
	}
	return 4, 8 << 30
}

func machine(image, root, data, console string, nic *vz.VirtioNetworkDeviceConfiguration, cpus uint, memory uint64) (*vz.VirtualMachine, error) {
	m, err := readManifest(image, "")
	if err != nil {
		return nil, err
	}
	options := []vz.LinuxBootLoaderOption{vz.WithCommandLine(m.Command)}
	if m.Initrd != "" {
		options = append(options, vz.WithInitrd(filepath.Join(image, "initrd")))
	}
	loader, err := vz.NewLinuxBootLoader(filepath.Join(image, "vmlinuz"), options...)
	if err != nil {
		return nil, err
	}
	config, err := vz.NewVirtualMachineConfiguration(loader, cpus, memory)
	if err != nil {
		return nil, err
	}
	config.SetNetworkDevicesVirtualMachineConfiguration([]*vz.VirtioNetworkDeviceConfiguration{nic})
	var disks []vz.StorageDeviceConfiguration
	for _, path := range []string{root, data} {
		device, err := vz.NewDiskImageStorageDeviceAttachmentWithCacheAndSync(path, false, vz.DiskImageCachingModeCached, vz.DiskImageSynchronizationModeFsync)
		if err != nil {
			return nil, err
		}
		block, err := vz.NewVirtioBlockDeviceConfiguration(device)
		if err != nil {
			return nil, err
		}
		disks = append(disks, block)
	}
	config.SetStorageDevicesVirtualMachineConfiguration(disks)
	entropy, err := vz.NewVirtioEntropyDeviceConfiguration()
	if err != nil {
		return nil, err
	}
	config.SetEntropyDevicesVirtualMachineConfiguration([]*vz.VirtioEntropyDeviceConfiguration{entropy})
	socket, err := vz.NewVirtioSocketDeviceConfiguration()
	if err != nil {
		return nil, err
	}
	config.SetSocketDevicesVirtualMachineConfiguration([]vz.SocketDeviceConfiguration{socket})
	file, err := vz.NewFileSerialPortAttachment(console, false)
	if err != nil {
		return nil, err
	}
	serial, err := vz.NewVirtioConsoleDeviceSerialPortConfiguration(file)
	if err != nil {
		return nil, err
	}
	config.SetSerialPortsVirtualMachineConfiguration([]*vz.VirtioConsoleDeviceSerialPortConfiguration{serial})
	if _, err = config.Validate(); err != nil {
		return nil, err
	}
	return vz.NewVirtualMachine(config)
}

func openData(path string) (*os.File, error) {
	f, err := os.OpenFile(path, os.O_CREATE|os.O_EXCL|os.O_RDWR, 0600)
	if os.IsExist(err) {
		f, err = os.OpenFile(path, os.O_RDWR|unix.O_NOFOLLOW, 0)
	} else if err == nil {
		if err = f.Truncate(64 << 30); err != nil {
			f.Close()
			os.Remove(path)
			return nil, err
		}
	}
	if err != nil {
		return nil, err
	}
	return f, nil
}

func manage(c net.Conn, boot json.RawMessage, hostDial bool, facts *runFacts) error {
	in, out := json.NewDecoder(c), json.NewEncoder(c)
	var msg struct {
		Type string `json:"type"`
	}
	if err := in.Decode(&msg); err != nil {
		return err
	}
	if msg.Type != "booted" {
		return errors.New("expected booted")
	}
	facts.guestBooted()
	roots, err := trustedRoots()
	if err != nil {
		return err
	}
	if err := out.Encode(struct {
		Type     string          `json:"type"`
		Boot     json.RawMessage `json:"boot"`
		UnixMS   int64           `json:"unix_ms"`
		CA       string          `json:"ca_pem"`
		HostDial bool            `json:"host_dial,omitempty"`
	}{"config", boot, time.Now().UnixMilli(), roots, hostDial}); err != nil {
		return err
	}
	if err := in.Decode(&msg); err != nil {
		return err
	}
	if msg.Type != "ready" {
		return errors.New("expected ready")
	}
	return nil
}

func start(ctx context.Context, image, data, tunnel string, boot json.RawMessage, gateway *workspaceGateway, facts *runFacts, readyFunc func(*vz.VirtioSocketDevice)) error {
	return network(func(link vmNetwork) error {
		return launch(ctx, image, data, tunnel, boot, gateway, link, facts, readyFunc)
	})
}

func launch(ctx context.Context, image, data, tunnel string, boot json.RawMessage, gateway *workspaceGateway, link vmNetwork, facts *runFacts, readyFunc func(*vz.VirtioSocketDevice)) error {
	dir := filepath.Dir(data)
	if err := os.MkdirAll(dir, 0700); err != nil {
		return vmFailure("data_dir", err)
	}
	disk, err := openData(data)
	if err != nil {
		return vmFailure("data_disk", err)
	}
	disk.Close()
	// The host has only one VM per account. A previous crash can leave
	// cloned system disks here, alongside the persistent data disk.
	entries, err := os.ReadDir(dir)
	if err != nil {
		return vmFailure("data_dir", err)
	}
	for _, entry := range entries {
		if clone, _ := filepath.Match(".agent-vm-*", entry.Name()); clone && entry.IsDir() {
			if err := os.RemoveAll(filepath.Join(dir, entry.Name())); err != nil {
				return vmFailure("cleanup", err)
			}
		}
	}
	temp, err := os.MkdirTemp(dir, ".agent-vm-*")
	if err != nil {
		return vmFailure("clone_dir", err)
	}
	defer os.RemoveAll(temp)
	root := filepath.Join(temp, "root.img")
	if err = unix.Clonefile(filepath.Join(image, "root.img"), root, 0); err != nil {
		return vmFailure("clone", err)
	}

	hostMemory, err := unix.SysctlUint64("hw.memsize")
	if err != nil {
		return vmFailure("configure", fmt.Errorf("read hw.memsize: %w", err))
	}
	cpus, memory := vmResources(runtime.NumCPU(), hostMemory)
	facts.prepared()
	vm, err := machine(image, root, data, filepath.Join(dir, "console.log"), link.nic, cpus, memory)
	if err != nil {
		return vmFailure("configure", err)
	}
	listener, err := vm.SocketDevices()[0].Listen(17835)
	if err != nil {
		return vmFailure("listen_control", err)
	}
	defer listener.Close()
	workspace, err := vm.SocketDevices()[0].Listen(17833)
	if err != nil {
		return vmFailure("listen_workspace", err)
	}
	defer workspace.Close()
	running, cancel := context.WithCancel(ctx)
	defer cancel()
	go gateway.serve(running, workspace)
	if tunnel != "" {
		dial, err := vm.SocketDevices()[0].Listen(hostDialPort)
		if err != nil {
			return vmFailure("listen_dial", err)
		}
		defer dial.Close()
		go newHostDial(tunnel, &gateway.writes).serve(running, dial)
	}
	if err = vm.Start(); err != nil {
		return vmFailure("start", err)
	}
	facts.launched(memory)
	defer func() {
		if vm.CanStop() {
			if err := vm.Stop(); err != nil {
				vmFailure("stop", err)
			}
		}
	}()
	stopped := make(chan struct{})
	go func() {
		for s := range vm.StateChangedNotify() {
			if s == vz.VirtualMachineStateStopped || s == vz.VirtualMachineStateError {
				slog.Info("vm.vz", "failed", s == vz.VirtualMachineStateError)
				close(stopped)
				return
			}
		}
	}()
	type result struct {
		conn net.Conn
		err  error
	}
	ready := make(chan result, 1)
	go func() {
		c, err := listener.Accept()
		if err == nil {
			err = manage(c, boot, tunnel != "", facts)
		}
		ready <- result{c, err}
	}()
	var control net.Conn
	select {
	case r := <-ready:
		if r.err != nil {
			return vmFailure("handshake", r.err)
		}
		control = r.conn
	case <-ctx.Done():
		return ctx.Err()
	case <-stopped:
		return vmFailure("boot_stopped", errors.New("VM stopped before startup completed"))
	case <-time.After(60 * time.Second):
		return vmFailure("boot_timeout", errors.New("Agent VM startup timed out"))
	}
	device := vm.SocketDevices()[0]
	readyFunc(device)
	monitor := guestMonitor{gateway: gateway, link: link}
	return monitor.run(ctx, control, stopped, func() (net.Conn, error) {
		return device.Connect(17835)
	}, vm.RequestStop)
}

func notifyNetworkChange(control net.Conn) error {
	control.SetWriteDeadline(time.Now().Add(2 * time.Second))
	defer control.SetWriteDeadline(time.Time{})
	out := json.NewEncoder(control)
	if err := out.Encode(struct {
		Type   string `json:"type"`
		UnixMS int64  `json:"unix_ms"`
	}{"time", time.Now().UnixMilli()}); err != nil {
		return err
	}
	return out.Encode(map[string]string{"type": "network-changed"})
}

func main() {
	slog.SetDefault(slog.New(slog.NewJSONHandler(os.Stderr, nil)))
	http.DefaultClient.Transport = macHTTP{}
	if len(os.Args) == 2 && os.Args[1] == "network" {
		if err := runNetwork(); err != nil {
			vmFailure("network_run", err)
			os.Exit(1)
		}
		return
	}
	if len(os.Args) < 2 || (os.Args[1] != "start" && os.Args[1] != "serve" && os.Args[1] != "prepare") {
		fmt.Fprintln(os.Stderr, "expected prepare, start or serve")
		os.Exit(2)
	}
	socket := flag.String("socket", "", "private Agent socket")
	image := flag.String("image", "", "unpacked Agent VM directory")
	data := flag.String("data", "", "account data disk")
	tunnel := flag.String("tunnel", "", "packaged tunnel-native binary for host Dial")
	base := flag.String("source", "", "image layer URL or absolute directory")
	pin := flag.String("sha256", "", "pinned manifest SHA-256 for download")
	flag.CommandLine.Parse(os.Args[2:])
	if *image == "" || (os.Args[1] != "prepare" && *data == "") {
		flag.Usage()
		os.Exit(2)
	}
	ctx, cancel := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer cancel()
	if os.Args[1] == "prepare" {
		if err := install(ctx, *image, *base, *pin, os.Stdout); err != nil {
			fmt.Fprintln(os.Stderr, err)
			var netErr net.Error
			if errors.As(err, &netErr) || errors.Is(err, errInterrupted) {
				os.Exit(75)
			}
			os.Exit(1)
		}
		return
	}
	if os.Args[1] == "serve" {
		if err := serve(ctx, *socket, *image, *data, *tunnel); err != nil {
			vmFailure("serve", err)
			os.Exit(1)
		}
		return
	}
	var boot json.RawMessage
	if err := json.NewDecoder(os.Stdin).Decode(&boot); err != nil {
		fmt.Fprintln(os.Stderr, "expected Boot JSON on stdin")
		os.Exit(2)
	}

	begin := time.Now()
	if err := start(ctx, *image, *data, *tunnel, boot, &workspaceGateway{}, nil, func(*vz.VirtioSocketDevice) { fmt.Printf("ready %d ms\n", time.Since(begin).Milliseconds()) }); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}
