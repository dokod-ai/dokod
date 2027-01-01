//go:build darwin && arm64

package main

import (
	"context"
	"io"
	"log/slog"
	"net"
	"os"
	"os/exec"
	"time"

	"github.com/Code-Hex/vz/v3"
	"github.com/containers/gvisor-tap-vsock/pkg/types"
	"golang.org/x/sys/unix"
)

type vmNetwork struct {
	nic       *vz.VirtioNetworkDeviceConfiguration
	stalled   chan struct{}
	restarted chan struct{}
}

// VZ keeps the same NIC for the whole boot. Keep both ends open in the host
// so a replacement network process can inherit the same datagram endpoint.
func network(run func(vmNetwork) error) error {
	pair, err := unix.Socketpair(unix.AF_UNIX, unix.SOCK_DGRAM, 0)
	if err != nil {
		return vmFailure("network_setup", err)
	}
	unix.CloseOnExec(pair[0])
	unix.CloseOnExec(pair[1])
	device := os.NewFile(uintptr(pair[0]), "virtio-net")
	defer device.Close()
	host := os.NewFile(uintptr(pair[1]), "usernet")
	defer host.Close()
	// Darwin's default 4 KiB queue holds just two MTU-sized frames.
	for _, fd := range pair {
		if err := unix.SetsockoptInt(fd, unix.SOL_SOCKET, unix.SO_RCVBUF, 1<<20); err != nil {
			vmFailure("network_buffer", err)
		}
	}
	attachment, err := vz.NewFileHandleNetworkDeviceAttachment(device)
	if err != nil {
		return vmFailure("network_setup", err)
	}
	nic, err := vz.NewVirtioNetworkDeviceConfiguration(attachment)
	if err != nil {
		return vmFailure("network_setup", err)
	}
	exe, err := os.Executable()
	if err != nil {
		return vmFailure("network_setup", err)
	}
	start := func() (*exec.Cmd, error) {
		cmd := exec.Command(exe, "network")
		cmd.ExtraFiles = []*os.File{host}
		cmd.Stderr = os.Stderr
		// EOF also stops the child if Agent Host itself dies.
		if _, err := cmd.StdinPipe(); err != nil {
			return nil, err
		}
		return cmd, cmd.Start()
	}
	child, err := start()
	if err != nil {
		return vmFailure("network_setup", err)
	}
	link := vmNetwork{nic: nic, stalled: make(chan struct{}), restarted: make(chan struct{}, 1)}
	stop := make(chan struct{})
	done := make(chan struct{})
	go func() {
		defer close(done)
		superviseNetwork(child, start, link, stop)
	}()
	defer func() {
		close(stop)
		<-done
	}()
	return run(link)
}

func superviseNetwork(child *exec.Cmd, start func() (*exec.Cmd, error), link vmNetwork, stop <-chan struct{}) {
	for {
		// Wait for the old reader to exit before handing the endpoint to another.
		exited := make(chan error, 1)
		go func(cmd *exec.Cmd) { exited <- cmd.Wait() }(child)
		started := time.Now()
		select {
		case <-stop:
			child.Process.Kill()
			<-exited
			return
		case <-link.stalled:
			slog.Warn("vm.network", "cause", "stalled")
			child.Process.Kill()
			<-exited
		case err := <-exited:
			if err != nil {
				vmFailure("network_exit", err, "duration_ms", elapsed(started))
			}
		}
		for {
			// A broken executable must not spin on startup.
			select {
			case <-stop:
				return
			case <-time.After(time.Until(started.Add(time.Second))):
			}
			var err error
			child, err = start()
			if err == nil {
				// One pending reset covers all lost connections, even if the
				// guest is still booting when the worker exits.
				select {
				case link.restarted <- struct{}{}:
					slog.Info("vm.network", "cause", "restarted")
				default:
				}
				break
			}
			vmFailure("network_restart", err)
			started = time.Now()
		}
	}
}

// The network stack lives only in this child. Its DNS and transport
// goroutines exit with the process.
func runNetwork() error {
	file := os.NewFile(3, "usernet")
	conn, err := net.FileConn(file)
	file.Close()
	if err != nil {
		return err
	}
	defer conn.Close()
	go func() {
		io.Copy(io.Discard, os.Stdin)
		os.Exit(0)
	}()
	go watchPath()
	sw, listener, err := newSwitch(systemProxy)
	if err != nil {
		return err
	}
	defer listener.Close()
	go func() {
		for {
			c, err := listener.Accept()
			if err != nil {
				return
			}
			c.SetWriteDeadline(time.Now().Add(time.Second))
			c.Write([]byte{1})
			c.Close()
		}
	}()
	return sw.Accept(context.Background(), conn, types.VfkitProtocol)
}
