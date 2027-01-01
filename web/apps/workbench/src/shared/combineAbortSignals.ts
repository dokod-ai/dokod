const noop = () => {};

/** Dispose when the owner finishes if none of the inputs has aborted. */
export function combineAbortSignals(signals: AbortSignal[]): {
  signal: AbortSignal;
  dispose: () => void;
} {
  if (typeof AbortSignal !== "undefined" && typeof AbortSignal.any === "function") {
    return { signal: AbortSignal.any(signals), dispose: noop };
  }

  const controller = new AbortController();
  const aborted = signals.find(signal => signal.aborted);
  if (aborted) {
    controller.abort(aborted.reason);
    return { signal: controller.signal, dispose: noop };
  }

  const inputs = new Set(signals);
  const dispose = () => {
    for (const signal of inputs) signal.removeEventListener("abort", abort);
    inputs.clear();
  };
  function abort(this: AbortSignal) {
    dispose();
    controller.abort(this.reason);
  }
  for (const signal of inputs) signal.addEventListener("abort", abort);
  return { signal: controller.signal, dispose };
}
