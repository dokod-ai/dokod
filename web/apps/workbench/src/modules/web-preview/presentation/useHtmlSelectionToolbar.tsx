import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { postHtmlPreviewPointerUp, type HtmlPreviewSelection } from "@dokod/file-viewer/react";
import type { AgentTranscriptSelectionAction } from "../../../shared/chat/quoteSelection";
import {
  buildSidebarSelectionCommand,
  SidebarHtmlSelectionToolbar,
  type SidebarHtmlSelection,
  type SidebarSelectionCallbacks,
  type SidebarSelectionSource,
} from "./previewSelection";

/**
 * The text selected in an HTML page and the toolbar floating over it, including the guard that
 * keeps the toolbar while the pointer is pressed on it.
 */
export function useHtmlSelectionToolbar({
  visible,
  htmlMode,
  htmlPreviewId,
  annotationActive,
  selectionSource,
  selectionAction,
  selectionCallbacksRef,
  pageOnScreenRef,
  htmlFrame,
  htmlFrameRef,
}: {
  visible: boolean;
  htmlMode: boolean;
  htmlPreviewId: string;
  annotationActive: boolean;
  selectionSource: SidebarSelectionSource;
  selectionAction: AgentTranscriptSelectionAction | null;
  selectionCallbacksRef: RefObject<SidebarSelectionCallbacks>;
  pageOnScreenRef: RefObject<boolean>;
  htmlFrame: HTMLIFrameElement | null;
  htmlFrameRef: RefObject<HTMLIFrameElement | null>;
}) {
  const annotationActiveRef = useRef(annotationActive);
  annotationActiveRef.current = annotationActive;
  const htmlQuoteToolbarRef = useRef<HTMLSpanElement | null>(null);
  const htmlToolbarPointerActiveRef = useRef(false);
  const pendingHtmlSelectionClearRef = useRef(false);
  const htmlToolbarReleaseTimerRef = useRef<number | null>(null);
  const [htmlSelection, setHtmlSelection] = useState<SidebarHtmlSelection | null>(null);
  const htmlSelectionRef = useRef<SidebarHtmlSelection | null>(null);
  htmlSelectionRef.current = htmlSelection;
  const resetHtmlToolbarPointerGuard = useCallback(() => {
    if (htmlToolbarReleaseTimerRef.current !== null) {
      window.clearTimeout(htmlToolbarReleaseTimerRef.current);
      htmlToolbarReleaseTimerRef.current = null;
    }
    htmlToolbarPointerActiveRef.current = false;
    pendingHtmlSelectionClearRef.current = false;
  }, []);
  const dismissHtmlSelection = useCallback(() => {
    resetHtmlToolbarPointerGuard();
    setHtmlSelection(null);
  }, [resetHtmlToolbarPointerGuard]);
  const onHtmlToolbarPointerDown = useCallback((event: { isPrimary: boolean; pointerType: string; button: number }) => {
    if (!event.isPrimary || (event.pointerType === "mouse" && event.button !== 0)) return;
    if (htmlToolbarReleaseTimerRef.current !== null) {
      window.clearTimeout(htmlToolbarReleaseTimerRef.current);
      htmlToolbarReleaseTimerRef.current = null;
    }
    htmlToolbarPointerActiveRef.current = true;
  }, []);
  const selectionSourceRef = useRef(selectionSource);
  selectionSourceRef.current = selectionSource;
  const selectionActionRef = useRef(selectionAction);
  selectionActionRef.current = selectionAction;

  const onHtmlSelection = useCallback((next: HtmlPreviewSelection | null) => {
    if (!next) {
      // Clicking the portaled host toolbar blurs the sandboxed iframe before mouseup/click fires;
      // defer empty-selection dismissal until after the pointer interaction completes.
      if (
        htmlToolbarPointerActiveRef.current ||
        htmlQuoteToolbarRef.current?.contains(document.activeElement)
      ) {
        pendingHtmlSelectionClearRef.current = true;
        return;
      }
      dismissHtmlSelection();
      return;
    }
    pendingHtmlSelectionClearRef.current = false;
    if (!pageOnScreenRef.current || annotationActiveRef.current || !selectionActionRef.current) {
      dismissHtmlSelection();
      return;
    }
    const frame = htmlFrameRef.current;
    if (!frame) return;
    const command = buildSidebarSelectionCommand(
      { text: next.text, location: next.location, tooLong: next.tooLong },
      selectionSourceRef.current,
      selectionCallbacksRef.current,
      () => frame.isConnected && pageOnScreenRef.current && !annotationActiveRef.current,
    );
    if (!command) {
      dismissHtmlSelection();
      return;
    }
    window.getSelection()?.removeAllRanges();
    setHtmlSelection({ command, selection: next });
  }, [dismissHtmlSelection]);

  useEffect(() => {
    if (!visible || !htmlMode || annotationActive || !selectionAction) {
      dismissHtmlSelection();
    }
  }, [annotationActive, dismissHtmlSelection, htmlMode, selectionAction, visible]);

  // Forward pointer releases that finish outside the HTML iframe so selection syncs cleanly,
  // and release the toolbar pointer guard after any click on the portaled toolbar completes.
  useEffect(() => {
    if (!visible || !htmlMode || !htmlPreviewId || annotationActive) return undefined;
    const scheduleToolbarPointerRelease = () => {
      if (!htmlToolbarPointerActiveRef.current) return;
      if (htmlToolbarReleaseTimerRef.current !== null) {
        window.clearTimeout(htmlToolbarReleaseTimerRef.current);
      }
      htmlToolbarReleaseTimerRef.current = window.setTimeout(() => {
        htmlToolbarReleaseTimerRef.current = null;
        htmlToolbarPointerActiveRef.current = false;
        // If no toolbar button click dismissed the toolbar on release (e.g. pointer dragged off
        // the button or released on padding/disabled button), close it cleanly regardless of
        // whether the sandboxed iframe's blur message arrived early or late.
        pendingHtmlSelectionClearRef.current = false;
        setHtmlSelection(null);
      }, 0);
    };
    const forwardPointerEnd = (event: PointerEvent) => {
      if (event.type === "pointerup") {
        if (!event.isPrimary || (event.pointerType === "mouse" && event.button !== 0)) return;
      } else if (event.isPrimary === false) {
        return;
      }
      if (htmlToolbarPointerActiveRef.current) {
        scheduleToolbarPointerRelease();
        return;
      }
      const element = htmlFrameRef.current;
      if (!element || document.activeElement !== element) return;
      if (event.target instanceof Node && htmlQuoteToolbarRef.current?.contains(event.target)) return;
      postHtmlPreviewPointerUp(element, htmlPreviewId);
    };
    const recoverToolbarPointerOutside = (event: PointerEvent) => {
      if (!htmlToolbarPointerActiveRef.current) return;
      if (
        !event.isPrimary ||
        event.pointerType !== "mouse" ||
        typeof event.buttons !== "number" ||
        (event.buttons & 1) !== 0
      ) {
        return;
      }
      scheduleToolbarPointerRelease();
    };
    const dismissOnHostScroll = () => {
      if (htmlToolbarPointerActiveRef.current) return;
      if (htmlSelectionRef.current) dismissHtmlSelection();
    };
    window.addEventListener("pointerup", forwardPointerEnd, { capture: true, passive: true });
    window.addEventListener("pointercancel", forwardPointerEnd, { capture: true, passive: true });
    window.addEventListener("pointermove", recoverToolbarPointerOutside, { capture: true, passive: true });
    window.addEventListener("scroll", dismissOnHostScroll, { capture: true, passive: true });
    window.addEventListener("resize", dismissOnHostScroll, { passive: true });
    return () => {
      resetHtmlToolbarPointerGuard();
      window.removeEventListener("pointerup", forwardPointerEnd, { capture: true });
      window.removeEventListener("pointercancel", forwardPointerEnd, { capture: true });
      window.removeEventListener("pointermove", recoverToolbarPointerOutside, { capture: true });
      window.removeEventListener("scroll", dismissOnHostScroll, { capture: true });
      window.removeEventListener("resize", dismissOnHostScroll);
    };
  }, [annotationActive, dismissHtmlSelection, htmlMode, htmlPreviewId, resetHtmlToolbarPointerGuard, visible]);

  const htmlSelectionToolbar =
    visible && !annotationActive && selectionAction && htmlSelection ? (
      <SidebarHtmlSelectionToolbar
        ref={htmlQuoteToolbarRef}
        frame={htmlFrame}
        action={selectionAction}
        selection={htmlSelection}
        onToolbarPointerDown={onHtmlToolbarPointerDown}
        onDismiss={dismissHtmlSelection}
      />
    ) : null;

  return { htmlSelectionRef, dismissHtmlSelection, onHtmlSelection, htmlSelectionToolbar };
}
