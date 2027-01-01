//go:build darwin && arm64

package main

/*
#include <libproc.h>
#include <sys/resource.h>

static int vm_footprint(int pid, uint64_t *bytes) {
	struct rusage_info_v4 usage;
	if (proc_pid_rusage(pid, RUSAGE_INFO_V4, (rusage_info_t *)&usage) != 0) return -1;
	*bytes = usage.ri_phys_footprint;
	return 0;
}
*/
import "C"

import (
	"runtime"
	"slices"
	"strings"
	"sync"
	"time"
	"unsafe"

	"golang.org/x/sys/unix"
)

const megabyte = 1 << 20

// The steps of a VM start, in order.
var startSteps = []string{"prepare", "boot", "agent_ready"}

// runFacts measures one VM run for its vm.ready and vm.stopped lines.
// Durations leave out the time the Mac slept.
type runFacts struct {
	mu      sync.Mutex
	ends    []time.Time // When the run began, then the end of each finished step.
	process int         // 0 while unknown.
	memory  uint64
}

func (f *runFacts) stepDone() {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.ends = append(f.ends, time.Now())
}

// steps lists how long each finished step took.
func (f *runFacts) steps() []any {
	f.mu.Lock()
	defer f.mu.Unlock()
	var fields []any
	for i, end := range f.ends[1:] {
		fields = append(fields, startSteps[i]+"_ms", end.Sub(f.ends[i]).Milliseconds())
	}
	return fields
}

// failed describes a start that stopped in the step after the finished ones.
func (f *runFacts) failed() []any {
	steps := f.steps()
	return append([]any{"step", startSteps[len(steps)/2]}, steps...)
}

// stopped describes a VM that had been ready.
func (f *runFacts) stopped() []any {
	f.mu.Lock()
	defer f.mu.Unlock()
	fields := []any{"uptime_ms", elapsed(f.ends[len(f.ends)-1])}
	if f.memory == 0 {
		return fields
	}
	fields = append(fields, "memory_mb", f.memory/megabyte)
	if host, err := unix.SysctlUint64("hw.memsize"); err == nil {
		_, limit := vmResources(runtime.NumCPU(), host)
		fields = append(fields, "memory_limit_mb", limit/megabyte)
	}
	return fields
}

// findProcess looks for the process of the VM that just started. macOS runs
// every VM in a process of its own and does not say whose it is, so only a
// single one that is not among the others before it can be this VM's.
func (f *runFacts) findProcess(others []int) {
	process := newProcess(others, vmProcesses())
	f.mu.Lock()
	defer f.mu.Unlock()
	f.process = process
}

func (f *runFacts) readMemory() {
	f.mu.Lock()
	defer f.mu.Unlock()
	var bytes C.uint64_t
	if f.process != 0 && C.vm_footprint(C.int(f.process), &bytes) == 0 {
		f.memory = uint64(bytes)
	}
}

func newProcess(others, now []int) int {
	found := slices.DeleteFunc(now, func(pid int) bool { return slices.Contains(others, pid) })
	if len(found) != 1 {
		return 0
	}
	return found[0]
}

func vmProcesses() []int {
	count := C.proc_listallpids(nil, 0)
	if count <= 0 {
		return nil
	}
	pids := make([]C.int, count+64)
	count = C.proc_listallpids(unsafe.Pointer(&pids[0]), C.int(len(pids))*C.int(unsafe.Sizeof(pids[0])))
	var found []int
	var path [C.PROC_PIDPATHINFO_MAXSIZE]C.char
	for _, pid := range pids[:max(0, min(int(count), len(pids)))] {
		n := C.proc_pidpath(pid, unsafe.Pointer(&path[0]), C.uint32_t(len(path)))
		if n > 0 && strings.HasSuffix(C.GoStringN(&path[0], n), "/com.apple.Virtualization.VirtualMachine") {
			found = append(found, int(pid))
		}
	}
	return found
}
