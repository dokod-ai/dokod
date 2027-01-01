import * as React from "react";

import { CloseIcon, SearchIcon } from "#icons/system-icons";
import { useComposedRefs } from "#lib/compose-refs";
import { cn, isImeKeyboardEvent } from "#lib/utils";
import { playUiSound, type UiSoundEffect } from "#sound";
import { Input } from "#components/input";

const IME_ESCAPE_GUARD_MS = 100;

interface SearchInputProps
  extends Omit<
    React.ComponentProps<"input">,
    "size" | "type" | "value" | "onChange"
  > {
  value: string;
  onValueChange: (value: string) => void;
  size?: "sm" | "default" | "lg";
  /** Accessible label for the clear button. The clear button renders only when provided. */
  clearLabel?: string;
  containerClassName?: string;
  /** Optional Web Audio cue played when clearing the search input (defaults to `"off"`, pass `false` to mute). */
  sound?: UiSoundEffect | false;
}

/**
 * Canonical recessed search field with leading search icon and optional
 * accessible clear button. Uses the same recessed well tokens and radii as
 * Input so search fields stay consistent across every surface.
 *
 * Buffers IME composition locally so pre-commit keystrokes never trigger parent
 * filtering or async store writebacks mid-composition, while deduplicating
 * Chrome/Safari compositionend and input ordering differences.
 */
function SearchInput({
  autoComplete = "off",
  autoCorrect = "off",
  className,
  clearLabel,
  containerClassName,
  disabled,
  enterKeyHint = "search",
  inputMode = "search",
  onBlur,
  onCompositionEnd,
  onCompositionStart,
  onFocus,
  onKeyDown,
  onPaste,
  onValueChange,
  ref,
  role = "searchbox",
  size = "default",
  sound = "off",
  spellCheck = false,
  value,
  ...props
}: SearchInputProps) {
  const innerRef = React.useRef<HTMLInputElement>(null);
  const composedRef = useComposedRefs(ref, innerRef);
  const [draftValue, setDraftValue] = React.useState(value);
  const composingRef = React.useRef(false);
  const compositionEndedAtRef = React.useRef(0);
  const compositionBaseValueRef = React.useRef(value);
  const pendingExternalValueRef = React.useRef<string | null>(null);
  const clearingCompositionRef = React.useRef(false);
  const clearingTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(
    null
  );
  const suppressBlurRef = React.useRef(false);
  const suppressFocusRef = React.useRef(false);
  const lastCommittedValueRef = React.useRef(value);
  const pendingCommitsRef = React.useRef<string[]>([]);

  const clearClearingCompositionState = React.useCallback(() => {
    clearingCompositionRef.current = false;
    if (clearingTimerRef.current !== null) {
      clearTimeout(clearingTimerRef.current);
      clearingTimerRef.current = null;
    }
  }, []);

  React.useEffect(() => {
    return () => {
      if (clearingTimerRef.current !== null) {
        clearTimeout(clearingTimerRef.current);
        clearingTimerRef.current = null;
      }
    };
  }, []);

  React.useEffect(() => {
    if (disabled) {
      composingRef.current = false;
      compositionEndedAtRef.current = 0;
      pendingExternalValueRef.current = null;
      pendingCommitsRef.current = [];
      clearClearingCompositionState();
      lastCommittedValueRef.current = value;
      setDraftValue(value);
      return;
    }

    const pending = pendingCommitsRef.current;
    if (pending.length > 0) {
      const matchIndex = pending.lastIndexOf(value);
      if (matchIndex !== -1) {
        pendingCommitsRef.current = pending.slice(matchIndex + 1);
        return;
      }
      pendingCommitsRef.current = [];
    }

    if (composingRef.current) {
      pendingExternalValueRef.current = value;
      return;
    }

    pendingExternalValueRef.current = null;
    lastCommittedValueRef.current = value;
    setDraftValue(value);
  }, [clearClearingCompositionState, disabled, value]);

  const commitValue = (nextValue: string) => {
    setDraftValue(nextValue);
    if (nextValue === lastCommittedValueRef.current) {
      return;
    }
    lastCommittedValueRef.current = nextValue;
    if (nextValue === value) {
      pendingCommitsRef.current = [];
    } else {
      pendingCommitsRef.current.push(nextValue);
    }
    onValueChange(nextValue);
  };

  const reconcileExternalValueOnCompositionEnd = (currentValue: string) => {
    const externalValue = pendingExternalValueRef.current;
    if (externalValue === null) {
      commitValue(currentValue);
      return;
    }
    pendingExternalValueRef.current = null;
    if (currentValue === compositionBaseValueRef.current) {
      // Composition was cancelled back to the pre-composition text after an
      // external reset; adopt the external value instead of resurrecting stale text.
      lastCommittedValueRef.current = externalValue;
      pendingCommitsRef.current = [];
      setDraftValue(externalValue);
      return;
    }
    lastCommittedValueRef.current = externalValue;
    commitValue(currentValue);
  };

  const handleCompositionStart = (
    event: React.CompositionEvent<HTMLInputElement>
  ) => {
    clearClearingCompositionState();
    composingRef.current = true;
    compositionBaseValueRef.current = lastCommittedValueRef.current;
    pendingExternalValueRef.current = null;
    onCompositionStart?.(event);
  };

  const handleCompositionEnd = (
    event: React.CompositionEvent<HTMLInputElement>
  ) => {
    composingRef.current = false;
    if (clearingCompositionRef.current) {
      // Keep clearingCompositionRef active through the current turn so Safari's
      // trailing input event after compositionend is also ignored.
      compositionEndedAtRef.current = 0;
      if (innerRef.current && innerRef.current.value !== "") {
        innerRef.current.value = "";
      }
      setDraftValue("");
      onCompositionEnd?.(event);
      return;
    }
    compositionEndedAtRef.current = performance.now();
    reconcileExternalValueOnCompositionEnd(event.currentTarget.value);
    onCompositionEnd?.(event);
  };

  const handleChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    if (clearingCompositionRef.current) {
      if (innerRef.current && innerRef.current.value !== "") {
        innerRef.current.value = "";
      }
      setDraftValue("");
      return;
    }
    const nextValue = event.currentTarget.value;
    if (composingRef.current) {
      setDraftValue(nextValue);
      return;
    }
    commitValue(nextValue);
  };

  const handleFocus = (event: React.FocusEvent<HTMLInputElement>) => {
    if (suppressFocusRef.current) {
      return;
    }
    onFocus?.(event);
  };

  const handleBlur = (event: React.FocusEvent<HTMLInputElement>) => {
    if (suppressBlurRef.current) {
      return;
    }
    const wasComposing = composingRef.current;
    composingRef.current = false;
    const currentValue = event.currentTarget.value;
    if (wasComposing) {
      reconcileExternalValueOnCompositionEnd(currentValue);
    } else if (currentValue !== lastCommittedValueRef.current) {
      commitValue(currentValue);
    }
    onBlur?.(event);
  };

  const handlePaste = (event: React.ClipboardEvent<HTMLInputElement>) => {
    clearClearingCompositionState();
    onPaste?.(event);
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    clearClearingCompositionState();
    const isImeEvent = composingRef.current || isImeKeyboardEvent(event);
    if (event.key === "Escape") {
      if (
        !composingRef.current &&
        compositionEndedAtRef.current > 0 &&
        performance.now() - compositionEndedAtRef.current < IME_ESCAPE_GUARD_MS
      ) {
        // Composition has already ended (e.g. Safari fires compositionend before
        // Escape keydown); preventDefault stops parent Drawer/Dialog dismissal.
        event.preventDefault();
        return;
      }
      if (isImeEvent) {
        return;
      }
    } else if (
      isImeEvent &&
      (event.key === "Enter" ||
        event.key === "ArrowDown" ||
        event.key === "ArrowUp")
    ) {
      return;
    }
    onKeyDown?.(event);
    if (
      event.key === "Escape" &&
      !event.defaultPrevented &&
      !disabled &&
      draftValue.length > 0
    ) {
      // Preserve native type="search" Escape-to-clear semantics for callers
      // without a custom Escape handler (and stop outer Dialog/Drawer dismissal).
      event.preventDefault();
      handleClear(event);
    }
  };

  const handleClear = (event?: React.SyntheticEvent | Event) => {
    if (sound !== false) {
      playUiSound(sound, { event });
    }
    const wasComposing = composingRef.current;
    composingRef.current = false;
    const externalValue = pendingExternalValueRef.current;
    pendingExternalValueRef.current = null;
    if (externalValue !== null) {
      lastCommittedValueRef.current = externalValue;
    }
    if (value !== "" || lastCommittedValueRef.current !== "") {
      commitValue("");
    } else {
      pendingCommitsRef.current = [];
      lastCommittedValueRef.current = "";
      setDraftValue("");
    }
    if (wasComposing && innerRef.current) {
      clearClearingCompositionState();
      clearingCompositionRef.current = true;
      const wasFocused = document.activeElement === innerRef.current;
      suppressBlurRef.current = true;
      try {
        innerRef.current.value = "";
        innerRef.current.blur();
      } finally {
        suppressBlurRef.current = false;
      }
      clearingTimerRef.current = setTimeout(() => {
        clearingTimerRef.current = null;
        clearingCompositionRef.current = false;
      }, 0);
      compositionEndedAtRef.current = 0;
      suppressFocusRef.current = wasFocused;
      try {
        innerRef.current.focus();
      } finally {
        suppressFocusRef.current = false;
      }
      return;
    }
    compositionEndedAtRef.current = 0;
    innerRef.current?.focus();
  };

  const hasClearSlot = Boolean(clearLabel);
  const showClear = draftValue.length > 0 && !disabled && hasClearSlot;
  const isSmall = size === "sm";

  return (
    <div
      data-slot="search-input"
      data-size={size}
      className={cn("relative flex min-w-0 items-center", containerClassName)}
    >
      <SearchIcon
        aria-hidden="true"
        className={cn(
          "pointer-events-none absolute top-1/2 -translate-y-1/2 text-[var(--text-tertiary)]",
          isSmall ? "left-2.5 size-3.5" : "left-3 size-3.5"
        )}
      />
      <Input
        ref={composedRef}
        type="text"
        role={role}
        inputMode={inputMode}
        enterKeyHint={enterKeyHint}
        autoComplete={autoComplete}
        autoCorrect={autoCorrect}
        spellCheck={spellCheck}
        size={size}
        value={draftValue}
        disabled={disabled}
        onChange={handleChange}
        onCompositionStart={handleCompositionStart}
        onCompositionEnd={handleCompositionEnd}
        onFocus={handleFocus}
        onBlur={handleBlur}
        onPaste={handlePaste}
        onKeyDown={handleKeyDown}
        className={cn(
          isSmall ? "pl-7" : "pl-8",
          hasClearSlot ? (isSmall ? "pr-7" : "pr-8") : undefined,
          className
        )}
        {...props}
      />
      {showClear ? (
        <button
          type="button"
          aria-label={clearLabel}
          data-slot="search-input-clear"
          data-sound={sound === false ? "none" : sound}
          className="absolute top-1/2 right-1.5 inline-flex size-5 -translate-y-1/2 cursor-pointer items-center justify-center rounded-[var(--radius-control)] border border-transparent text-[var(--text-tertiary)] transition-colors duration-[var(--duration-tactile)] ease-[var(--ease-out)] outline-none hover:bg-[var(--transparency-hover)] hover:text-[var(--text-primary)] focus-visible:border-[var(--border-focus)] focus-visible:shadow-[var(--focus-halo)]"
          onMouseDown={(event) => event.preventDefault()}
          onClick={(event) => handleClear(event)}
        >
          <CloseIcon aria-hidden="true" className="size-3.5" />
        </button>
      ) : null}
    </div>
  );
}

export { SearchInput, type SearchInputProps };
