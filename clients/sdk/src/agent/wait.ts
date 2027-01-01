/** Bounded observation of already accepted work. Never submits, retries or activates. */
export async function waitFor<T>(
  read: (signal: AbortSignal) => Promise<T>,
  settled: (value: T) => boolean,
  waitMs: number,
  signal: AbortSignal,
): Promise<T> {
  if (!Number.isInteger(waitMs) || waitMs < 0 || waitMs > 30_000)
    throw new Error("waitMs must be an integer between 0 and 30000");
  signal.throwIfAborted();
  if (!waitMs) return read(signal);
  const deadline = AbortSignal.timeout(waitMs);
  const bounded = AbortSignal.any([signal, deadline]);
  let last: T | undefined;
  let observed = false;
  try {
    while (true) {
      last = await read(bounded);
      observed = true;
      if (settled(last)) return last;
      await new Promise<void>((resolve, reject) => {
        const done = () => {
          clearTimeout(timer);
          bounded.removeEventListener("abort", abort);
          resolve();
        };
        const abort = () => {
          clearTimeout(timer);
          bounded.removeEventListener("abort", abort);
          reject(bounded.reason);
        };
        const timer = setTimeout(done, 1000);
        bounded.addEventListener("abort", abort, { once: true });
        if (bounded.aborted) abort();
      });
    }
  } catch (error) {
    signal.throwIfAborted();
    if (deadline.aborted && observed) return last as T;
    throw error;
  }
}
