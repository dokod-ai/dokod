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
	"strings"
	"sync"
	"time"
	"unsafe"
)

const megabyte = 1 << 20

// runFacts measures one VM run for its vm.ready and vm.stopped lines. A nil
// value measures nothing. Durations leave out the time the Mac slept.
type runFacts struct {
	mu                       sync.Mutex
	started                  time.Time
	running, booted, serving time.Time
	before                   map[int]bool
	process                  int
	memory, limit            uint64
}

func (f *runFacts) mark(at *time.Time) {
	f.mu.Lock()
	defer f.mu.Unlock()
	*at = time.Now()
}

// prepared lists the VM processes that are not this run's.
func (f *runFacts) prepared() {
	if f == nil {
		return
	}
	before := map[int]bool{}
	for _, pid := range vmProcesses() {
		before[pid] = true
	}
	f.mu.Lock()
	defer f.mu.Unlock()
	f.before = before
}

// launched ends the prepare step. macOS runs every VM in a process of its own
// and does not say whose it is. Only a single new one can be this run's.
func (f *runFacts) launched(limit uint64) {
	if f == nil {
		return
	}
	f.mark(&f.running)
	process := newProcess(f.before, vmProcesses())
	f.mu.Lock()
	defer f.mu.Unlock()
	f.process, f.limit = process, limit
}

func (f *runFacts) guestBooted() {
	if f != nil {
		f.mark(&f.booted)
	}
}

// sample keeps the last reading: the process is gone once the VM has stopped.
func (f *runFacts) sample() {
	if f == nil {
		return
	}
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.process == 0 || !isVMProcess(f.process) {
		return
	}
	var bytes C.uint64_t
	if C.vm_footprint(C.int(f.process), &bytes) == 0 {
		f.memory = uint64(bytes)
	}
}

// ready ends the start and returns its steps.
func (f *runFacts) ready() []any {
	f.mark(&f.serving)
	return f.steps()
}

// steps lists the finished steps of the start.
func (f *runFacts) steps() []any {
	f.mu.Lock()
	defer f.mu.Unlock()
	var fields []any
	from := f.started
	for _, step := range []struct {
		name string
		end  time.Time
	}{{"prepare_ms", f.running}, {"boot_ms", f.booted}, {"agent_ready_ms", f.serving}} {
		if step.end.IsZero() {
			break
		}
		fields = append(fields, step.name, step.end.Sub(from).Milliseconds())
		from = step.end
	}
	return fields
}

// failed describes a start that did not end.
func (f *runFacts) failed() []any {
	steps := f.steps()
	return append([]any{"step", []string{"prepare", "boot", "agent_ready"}[len(steps)/2]}, steps...)
}

// stopped describes a VM that had been ready.
func (f *runFacts) stopped() []any {
	f.mu.Lock()
	defer f.mu.Unlock()
	fields := []any{"uptime_ms", elapsed(f.serving)}
	if f.memory > 0 {
		fields = append(fields, "memory_mb", f.memory/megabyte, "memory_limit_mb", f.limit/megabyte)
	}
	return fields
}

func newProcess(before map[int]bool, now []int) int {
	found := 0
	for _, pid := range now {
		if before[pid] {
			continue
		}
		if found != 0 {
			return 0
		}
		found = pid
	}
	return found
}

func vmProcesses() []int {
	count := C.proc_listallpids(nil, 0)
	if count <= 0 {
		return nil
	}
	pids := make([]C.int, count+64)
	count = C.proc_listallpids(unsafe.Pointer(&pids[0]), C.int(len(pids))*C.int(unsafe.Sizeof(pids[0])))
	var found []int
	for _, pid := range pids[:max(0, min(int(count), len(pids)))] {
		if isVMProcess(int(pid)) {
			found = append(found, int(pid))
		}
	}
	return found
}

func isVMProcess(pid int) bool {
	var path [C.PROC_PIDPATHINFO_MAXSIZE]C.char
	n := C.proc_pidpath(C.int(pid), unsafe.Pointer(&path[0]), C.uint32_t(len(path)))
	return n > 0 && strings.HasSuffix(C.GoStringN(&path[0], n), "/com.apple.Virtualization.VirtualMachine")
}
