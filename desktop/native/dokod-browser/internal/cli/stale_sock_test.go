package cli

import (
	"syscall"
)

func createStaleUnixSocket(sockPath string) (int, error) {
	fd, err := syscall.Socket(syscall.AF_UNIX, syscall.SOCK_STREAM, 0)
	if err != nil {
		return -1, err
	}
	if err := syscall.Bind(fd, &syscall.SockaddrUnix{Name: sockPath}); err != nil {
		_ = syscall.Close(fd)
		return -1, err
	}
	// Close the bound socket fd without unlinking the path -> ECONNREFUSED on connect.
	_ = syscall.Close(fd)
	return -1, nil
}

func closeFD(fd int) {
	if fd >= 0 {
		_ = syscall.Close(fd)
	}
}
