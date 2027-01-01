---
name: dokod-perf
description: Measurement-driven performance optimization, sustained hillclimbing, and benchmark data audits. Use when investigating a performance bottleneck, optimizing speed, latency, or memory, or checking whether performance comparison data can be trusted. For functional errors, crashes, or routine defects with no performance goal, use dokod-debug.
---

# Performance optimization and benchmark audit

**Tie every change to measured data. Never claim a speedup from reading code, and do not choose an approach by eyeballing numbers.**

## 1. Build a baseline and a real profile first

- **First write down the claim to verify** (such as "p50 for exporting 60,000 rows is 30% faster"). Prefer the repository's existing benchmark or load test scripts. First see what the measurement script actually counts and what it misses, and confirm that no significant background load interferes with the test environment (when you cannot clear the load, alternate runs of the two sides and say so). Then run the baseline.
- **Profile and time in separate runs**: A profiler or tracer slows the program down. Profile in a separate run to find hot spots (CPU, I/O, locks, and for Web the network and main-thread trace through `dokod-browser`), and do not attach a profiler during formal timing.
- **Try options from cheapest to most expensive, and stop when you reach the target**:
  1. Do not do it at all (delete work that nobody uses instead of making it faster)
  2. Do it only once (cache or reuse the result)
  3. Do less of it
  4. Do it later
  5. Do it while nobody is watching (precompute / warm up in the background)
  6. Do it concurrently
  7. Do it more cheaply (algorithm / data structure / memory allocation)

## 2. The 7-question benchmark audit (required for the baseline and every re-measurement)

Answer with evidence from actual runs. **Judge the result `inconclusive` when you cannot name the limiter, when one side is not tuned for production, or when question 3, 4, 6, or 7 does not pass. Judge it `no measurable difference` when the runs are valid but the difference falls within the variation**:

1. **Why is it not twice as fast?** You must name the current real limiter (CPU, I/O, locks, a saturated load generator, and so on) and map it to the source code.
2. **Are both sides tuned for production?** Both use release or production flags and the same cache warmth, batching, and indexes. When the limiter is a default configuration, tune both sides to match before you compare implementations.
3. **Does it exceed a physical limit?** Do the arithmetic on bandwidth, core count, and share of time (cutting a step that takes 10% caps the total speedup at about 11%). A result above the limit usually means that you measured a cache, idle spinning, or a bug.
4. **Are there errors or wrong results?** Count the failures and check that the output is correct (errors are often fast, but they are not an optimization).
5. **Does it reproduce reliably?** Alternate `A, B, A, B…` for at least 5 rounds per side, and report the median and the range of variation. A difference smaller than the variation counts as no significant difference.
6. **Does it really matter end to end?** You must weigh a micro-benchmark against its share of the end-to-end path that the user waits for.
7. **Did the work really run inside the timed region?** Verify that requests arrived, writes reached the disk, and results were really consumed (rule out a generator that was never iterated, a missing `await`, or JIT dead code elimination).

(When the user only wants a rough estimate, you may run a single round, but it must still pass questions 4 and 7, and you must state that it is only a single round. Never use a rough estimate to choose an approach.)

## 3. Single-variable iteration and hillclimbing

- **One change, one measurement, keep it or revert it completely**: Never stack unverified changes, and do not keep a tweak that "feels like it might help". Correctness and simplicity rank above benchmark scores.
- **Sustained hillclimbing mode** (iterating over many rounds toward a strict target): First freeze one reproducible benchmark command (which itself outputs the error count and the amount of work completed) and a regression test gate. Make each accepted change its own commit. Directly revert a change that does not rise above the noise or that breaks the gate. Record one line per round (hypothesis / change / before / after / kept or reverted). When several rejections in a row put you on a plateau, first switch to another category of optimization or reread the source code, then decide whether to stop.

## 4. Report

Open with the conclusion (`faster` / `slower` / `no measurable difference` / `inconclusive`). State the metric change with units, the number of rounds, the range of variation, the current limiter, and the path of the measured output (for `inconclusive`, state the gap directly). In a PR body, keep only 1 headline metric, and put the full rounds and details in a file or behind a link.
