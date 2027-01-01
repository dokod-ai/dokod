import {
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type CompositionEvent,
  type FocusEvent
} from "react";

export interface UseComposedInputValueInput {
  /** Optional post-composition normalizer (e.g. length clamp); never runs mid-composition. */
  normalize?: (value: string) => string;
  onCommit: (value: string) => void;
  value: string;
}

export interface UseComposedInputValueResult {
  clearValue: () => void;
  commitValue: (value: string) => void;
  isComposing: boolean;
  onBlur: (event: FocusEvent<HTMLInputElement | HTMLTextAreaElement>) => void;
  onChange: (
    event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>
  ) => void;
  onCompositionEnd: (
    event: CompositionEvent<HTMLInputElement | HTMLTextAreaElement>
  ) => void;
  onCompositionStart: () => void;
  value: string;
}

export interface ComposedInputMachineOptions {
  initialValue: string;
  normalize?: (value: string) => string;
  onCommit: (value: string) => void;
  onStateChange?: (state: { isComposing: boolean; value: string }) => void;
  scheduleTimer?: (fn: () => void) => ReturnType<typeof setTimeout>;
  cancelTimer?: (timer: ReturnType<typeof setTimeout>) => void;
}

export interface ComposedInputMachine {
  getState: () => { isComposing: boolean; value: string };
  updateCallbacks: (callbacks: {
    normalize?: (value: string) => string;
    onCommit: (value: string) => void;
  }) => void;
  syncExternalValue: (value: string) => void;
  clearValue: () => void;
  commitValue: (rawValue: string) => void;
  handleChange: (nextValue: string) => void;
  handleCompositionStart: () => void;
  handleCompositionEnd: (currentValue: string) => void;
  handleBlur: (readCurrentValue: () => string) => void;
  dispose: () => void;
}

export function createComposedInputMachine(
  options: ComposedInputMachineOptions
): ComposedInputMachine {
  let normalize = options.normalize;
  let onCommit = options.onCommit;
  const onStateChange = options.onStateChange;
  const scheduleTimer =
    options.scheduleTimer ?? ((fn: () => void) => setTimeout(fn, 0));
  const cancelTimer =
    options.cancelTimer ??
    ((timer: ReturnType<typeof setTimeout>) => clearTimeout(timer));

  let prevExternalValue = options.initialValue;
  let pendingCommits: string[] = [];
  let pendingExternalValue: string | null = null;
  let lastCommittedValue = options.initialValue;
  let localValue = options.initialValue;
  let isComposing = false;
  let pendingBlurCommit = false;
  let blurTimer: ReturnType<typeof setTimeout> | null = null;

  const emitState = () => {
    onStateChange?.({ isComposing, value: localValue });
  };

  const setLocal = (next: string) => {
    if (localValue !== next) {
      localValue = next;
      emitState();
    }
  };

  const setComposing = (next: boolean) => {
    if (isComposing !== next) {
      isComposing = next;
      emitState();
    }
  };

  const cancelPendingBlurCommit = () => {
    pendingBlurCommit = false;
    if (blurTimer !== null) {
      cancelTimer(blurTimer);
      blurTimer = null;
    }
  };

  const commitValue = (rawValue: string) => {
    const nextValue = normalize ? normalize(rawValue) : rawValue;
    setLocal(nextValue);
    if (nextValue === lastCommittedValue) {
      if (nextValue === prevExternalValue) {
        pendingCommits = [];
      }
      return;
    }
    lastCommittedValue = nextValue;
    if (nextValue === prevExternalValue && pendingCommits.length === 0) {
      pendingCommits = [];
    } else {
      pendingCommits.push(nextValue);
    }
    onCommit(nextValue);
  };

  const finishComposition = (currentValue: string) => {
    const externalValue = pendingExternalValue;
    if (externalValue !== null) {
      // External value changed while composing (e.g., record switch or form reset):
      // adopt the new external value and discard the stale composition draft.
      pendingExternalValue = null;
      lastCommittedValue = externalValue;
      pendingCommits = [];
      setLocal(externalValue);
      return;
    }
    commitValue(currentValue);
  };

  return {
    getState: () => ({ isComposing, value: localValue }),
    updateCallbacks: (callbacks) => {
      normalize = callbacks.normalize;
      onCommit = callbacks.onCommit;
    },
    syncExternalValue: (value: string) => {
      const externalValueChanged = value !== prevExternalValue;
      prevExternalValue = value;

      if (!externalValueChanged) {
        // Parent value has not changed since our last observation: keep any
        // in-flight local commits intact instead of reverting to the stale prop.
        if (
          !isComposing &&
          pendingCommits.length === 0 &&
          pendingExternalValue !== null
        ) {
          const externalValue = pendingExternalValue;
          pendingExternalValue = null;
          lastCommittedValue = externalValue;
          setLocal(externalValue);
        }
        return;
      }

      if (pendingCommits.length > 0) {
        const matchIndex = pendingCommits.lastIndexOf(value);
        if (matchIndex !== -1) {
          pendingCommits = pendingCommits.slice(matchIndex + 1);
          if (pendingCommits.length === 0) {
            lastCommittedValue = value;
          }
          return;
        }
        // External value changed to a value outside our in-flight commits
        // (e.g., explicit reset or switching target record).
        pendingCommits = [];
      }

      if (isComposing) {
        pendingExternalValue = value;
        return;
      }

      pendingExternalValue = null;
      lastCommittedValue = value;
      setLocal(value);
    },
    clearValue: () => {
      cancelPendingBlurCommit();
      setComposing(false);
      pendingExternalValue = null;
      commitValue("");
    },
    commitValue,
    handleChange: (nextValue: string) => {
      if (!isComposing) {
        commitValue(nextValue);
        return;
      }
      setLocal(nextValue);
    },
    handleCompositionStart: () => {
      cancelPendingBlurCommit();
      pendingExternalValue = null;
      setComposing(true);
    },
    handleCompositionEnd: (currentValue: string) => {
      cancelPendingBlurCommit();
      setComposing(false);
      finishComposition(currentValue);
    },
    handleBlur: (readCurrentValue: () => string) => {
      if (isComposing) {
        // Some browsers/IMEs fire `blur` immediately before `compositionend`.
        // Defer committing to the next turn so `compositionend` can commit once
        // with finalized text instead of double-committing raw preedit + result.
        cancelPendingBlurCommit();
        pendingBlurCommit = true;
        blurTimer = scheduleTimer(() => {
          blurTimer = null;
          if (!pendingBlurCommit) {
            return;
          }
          pendingBlurCommit = false;
          if (isComposing) {
            setComposing(false);
            finishComposition(readCurrentValue());
          }
        });
        return;
      }
      const currentValue = readCurrentValue();
      if (currentValue !== lastCommittedValue) {
        commitValue(currentValue);
      }
    },
    dispose: () => {
      cancelPendingBlurCommit();
    }
  };
}

export function useComposedInputValue({
  normalize,
  onCommit,
  value
}: UseComposedInputValueInput): UseComposedInputValueResult {
  const [state, setState] = useState(() => ({ isComposing: false, value }));
  const machineRef = useRef<ComposedInputMachine | null>(null);
  if (machineRef.current === null) {
    machineRef.current = createComposedInputMachine({
      initialValue: value,
      normalize,
      onCommit,
      onStateChange: (next) => {
        setState((prev) =>
          prev.isComposing === next.isComposing && prev.value === next.value
            ? prev
            : next
        );
      }
    });
  }
  const machine = machineRef.current;
  machine.updateCallbacks({ normalize, onCommit });

  useEffect(() => {
    return () => {
      machine.dispose();
    };
  }, [machine]);

  useEffect(() => {
    machine.syncExternalValue(value);
  }, [machine, state.isComposing, value]);

  return {
    clearValue: () => machine.clearValue(),
    commitValue: (nextValue: string) => machine.commitValue(nextValue),
    isComposing: state.isComposing,
    onBlur: (event: FocusEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      const target = event.currentTarget;
      machine.handleBlur(() => target.value);
    },
    onChange: (event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      machine.handleChange(event.currentTarget.value);
    },
    onCompositionEnd: (
      event: CompositionEvent<HTMLInputElement | HTMLTextAreaElement>
    ) => {
      machine.handleCompositionEnd(event.currentTarget.value);
    },
    onCompositionStart: () => {
      machine.handleCompositionStart();
    },
    value: state.value
  };
}
