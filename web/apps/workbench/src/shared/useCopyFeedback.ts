import { useCallback, useEffect, useRef, useState } from "react";
import {
  showCopiedPop,
  type CopiedPopAnchor,
} from "@dokod/ui-system/components/copy-feedback";
import { toast } from "@dokod/ui-system/components/sonner";
import { playUiSound } from "@dokod/ui-system/sound";
import { useDokodI18n } from "../i18n";

export const CANONICAL_COPY_RESET_MS = 1500;

/**
 * Writes text to the clipboard with an `execCommand("copy")` fallback when the
 * Clipboard API is unavailable or blocked. Never reports success optimistically.
 */
export async function copyTextToClipboard(text: string): Promise<boolean> {
  if (!text) return false;
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to legacy textarea copy fallback below.
    }
  }
  if (typeof document === "undefined" || !document.body) return false;
  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.setAttribute("readonly", "");
  textarea.style.position = "fixed";
  textarea.style.top = "-9999px";
  textarea.style.left = "-9999px";
  textarea.style.opacity = "0";
  document.body.appendChild(textarea);
  const selection = document.getSelection();
  const previousRange =
    selection && selection.rangeCount > 0 ? selection.getRangeAt(0) : null;
  try {
    textarea.focus({ preventScroll: true });
    textarea.select();
    textarea.setSelectionRange(0, textarea.value.length);
    return document.execCommand("copy");
  } catch {
    return false;
  } finally {
    textarea.remove();
    if (selection && previousRange) {
      selection.removeAllRanges();
      selection.addRange(previousRange);
    }
  }
}

export interface CopyFeedbackCallOptions {
  /** Key identifying which item/button is marked copied (defaults to `"default"`). */
  readonly key?: string;
  /** Persistent anchor element or pointer position for `showCopiedPop`. */
  readonly anchor?: CopiedPopAnchor | null;
  readonly side?: "left" | "right";
  /** The trigger itself announces success via a live label. */
  readonly inlineSuccess?: boolean;
  /** Override the localized confirmation shown in the anchored label or toast. */
  readonly copiedLabel?: string;
  /** Override localized failure toast message. */
  readonly failedLabel?: string;
  /**
   * Set to `true` when the trigger does NOT render `<CopyStateIcon>` (e.g. a
   * closing menu item), so confirmation sound still plays once.
   */
  readonly playSound?: boolean;
}

export interface UseCopyFeedbackOptions {
  readonly resetMs?: number;
  readonly copiedLabel?: string;
  readonly failedLabel?: string;
}

/**
 * Single canonical copy-feedback hook across Workbench:
 * - Persistent button: pair `copied` with `<CopyStateIcon>` (`1500ms` reset;
 *   sound fires once inside `CopyStateIcon`) + `showCopiedPop` (falls back to
 *   `toast.success` automatically when the anchor unmounts).
 * - Closing menu item: omit `anchor` (or pass pointer coords) with `playSound: true`.
 * - Failures always surface via `toast.warning` after `execCommand` fallback.
 */
export function useCopyFeedback(options: UseCopyFeedbackOptions = {}) {
  const { t } = useDokodI18n();
  const resetMs = options.resetMs ?? CANONICAL_COPY_RESET_MS;
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const timerRef = useRef<number | null>(null);
  const mountedRef = useRef(true);
  const requestSeqRef = useRef(0);

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      clearTimer();
    };
  }, [clearTimer]);

  const reset = useCallback(() => {
    requestSeqRef.current += 1;
    clearTimer();
    setCopiedKey(null);
  }, [clearTimer]);

  const copy = useCallback(
    async (text: string, callOptions: CopyFeedbackCallOptions = {}): Promise<boolean> => {
      const requestSeq = ++requestSeqRef.current;
      const key = callOptions.key ?? "default";
      const okLabel =
        callOptions.copiedLabel ?? options.copiedLabel ?? t("common.actions.copied");
      const errLabel =
        callOptions.failedLabel ??
        options.failedLabel ??
        t("common.chat.messages.copyFailed");

      const ok = await copyTextToClipboard(text);
      if (requestSeqRef.current !== requestSeq) {
        return ok;
      }

      if (!ok) {
        if (mountedRef.current) {
          clearTimer();
          setCopiedKey(null);
        }
        toast.warning(errLabel);
        return false;
      }

      if (mountedRef.current) {
        clearTimer();
        setCopiedKey(key);
        timerRef.current = window.setTimeout(() => {
          timerRef.current = null;
          if (mountedRef.current && requestSeqRef.current === requestSeq) {
            setCopiedKey(null);
          }
        }, resetMs);
      }

      if (callOptions.playSound) {
        playUiSound("confirm");
      }

      if (callOptions.inlineSuccess) return true;

      const popShown =
        callOptions.anchor != null
          ? showCopiedPop({ anchor: callOptions.anchor, label: okLabel, side: callOptions.side })
          : false;
      if (!popShown) {
        toast.success(okLabel);
      }

      return true;
    },
    [clearTimer, options.copiedLabel, options.failedLabel, resetMs, t],
  );

  return {
    copied: copiedKey !== null,
    copiedKey,
    isCopied: (key: string) => copiedKey === key,
    copy,
    reset,
  };
}
