// Loaded before every Workbench test file. Product code starts long fallback timers, such as a 30 s
// poll, that no test waits for; without this they hold a finished test process open until they fire.
// A test that does wait for one still gets it: a running test keeps its process alive. Do not use --test-force-exit for this:
// it drops tests without failing.
const LONG_MS = 10_000;
const { setTimeout: start } = globalThis;

globalThis.setTimeout = Object.assign(function setTimeout(callback, delay, ...args) {
  const timer = start(callback, delay, ...args);
  return delay >= LONG_MS ? timer.unref() : timer;
}, start);

// Broken code can keep a test process open for ever, and Node's own test timeout does not end it.
const limit = Number(process.env.DOKOD_TEST_FILE_TIMEOUT_MS || 120_000);
start(() => {
  console.error(`${process.argv[1]} was still running after ${limit / 1000} s`);
  process.exit(1);
}, limit).unref();
