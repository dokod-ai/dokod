//go:build darwin && arm64

package main

/*
#cgo LDFLAGS: -framework SystemConfiguration -framework Foundation
#include <stdlib.h>
char *copyPrimaryPath(void);
*/
import "C"

import (
	"log/slog"
	"os"
	"time"
	"unsafe"

	"golang.org/x/sys/unix"
)

func primaryPath() (string, bool) {
	value := C.copyPrimaryPath()
	if value == nil {
		return "", false
	}
	defer C.free(unsafe.Pointer(value))
	return C.GoString(value), true
}

// This runs only in the network child. The parent already owns replacement
// and will tell the guest when the new stack has taken over the same NIC.
func watchPath() {
	path, valid := primaryPath()
	wake, _ := unix.SysctlTimeval("kern.waketime")
	last := time.Now().Unix()
	for {
		time.Sleep(2 * time.Second)
		next, ok := primaryPath()
		woke, _ := unix.SysctlTimeval("kern.waketime")
		now := time.Now().Unix()
		// Refresh on a changed wake time after a sampling gap over five seconds.
		// This includes maintenance wakes after a long sleep.
		resumed := wake != nil && woke != nil && *wake != *woke && now-last > 5
		wake, last = woke, now
		if resumed || (valid && ok && next != "" && next != path) {
			if resumed {
				slog.Info("vm.network", "cause", "wake")
			} else {
				slog.Info("vm.network", "cause", "path_change")
			}
			os.Exit(0)
		}
		// Remember disconnection so coming back on the same route counts.
		if ok {
			path, valid = next, true
		}
	}
}
