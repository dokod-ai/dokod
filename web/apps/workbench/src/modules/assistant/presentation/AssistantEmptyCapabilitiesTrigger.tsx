import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import {
  LazyQuickPromptLibraryModal,
  preloadQuickPromptLibraryModal,
} from "../../../shared/chat/quickPromptLibraryLazy";
import { OverlayErrorBoundary } from "../../../shared/SurfaceErrorBoundary";
import type { QuickPromptItem } from "../../../shared/chat/quickPromptsStore";
export {
  clearPendingOpenPromptTemplatesRequest,
  consumePendingOpenPromptTemplatesRequest,
  hasPendingOpenPromptTemplatesRequest,
  requestOpenPromptTemplatesModal,
  subscribeOpenPromptTemplatesRequest,
} from "../../../shared/chat/promptTemplatesIntent";

/**
 * Manages the lazy QuickPromptLibraryModal for the Assistant page's
 * prompt-template requests, binding each open request to the active tab/surface
 * visibility, targeting the Template Gallery tab, and restoring focus cleanly
 * on close.
 */
export function useEmptyCapabilitiesPromptLibrary({
  visible = true,
  contextKey = "",
  templatesOnly = false,
  onRequireSignIn,
  onStagePrompt,
  onFocusComposerAfterSelect,
}: {
  visible?: boolean;
  contextKey?: string;
  templatesOnly?: boolean;
  onRequireSignIn?(): void;
  onStagePrompt?(prompt: string): void;
  onFocusComposerAfterSelect?(): void;
}) {
  const [open, setOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [openedContextKey, setOpenedContextKey] = useState<string | null>(null);
  const visibleRef = useRef(visible);
  visibleRef.current = visible;
  const contextKeyRef = useRef(contextKey);
  contextKeyRef.current = contextKey;
  const openedContextKeyRef = useRef(openedContextKey);
  openedContextKeyRef.current = openedContextKey;
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const fallbackFocusRef = useRef<HTMLElement | null>(null);
  const selectedOnCloseRef = useRef(false);
  const suppressRestoreFocusOnCloseRef = useRef(false);

  // Adopt concrete router/draft context if the modal was opened while Assistant
  // bootstrap was still resolving (`initial` -> concrete conversation).
  const isBootstrapTransition =
    open &&
    visible &&
    openedContextKey === "initial" &&
    contextKey !== "initial";
  const isCurrentContext =
    visible && (openedContextKey === contextKey || isBootstrapTransition);
  const effectiveOpen = open && isCurrentContext;

  useEffect(() => {
    if (!isBootstrapTransition) return;
    setOpenedContextKey(contextKey);
  }, [contextKey, isBootstrapTransition]);

  useEffect(() => {
    if (!open || isCurrentContext) return;
    selectedOnCloseRef.current = false;
    suppressRestoreFocusOnCloseRef.current = false;
    triggerRef.current = null;
    fallbackFocusRef.current = null;
    setOpen(false);
    setOpenedContextKey(null);
  }, [isCurrentContext, open]);

  const preloadCapabilitiesModal = useCallback(() => {
    preloadQuickPromptLibraryModal();
  }, []);

  const openCapabilitiesModal = useCallback((trigger: HTMLButtonElement | null) => {
    if (!visibleRef.current) return;
    triggerRef.current = trigger;
    const activeEl =
      !trigger &&
      typeof document !== "undefined" &&
      document.activeElement instanceof HTMLElement &&
      document.activeElement !== document.body &&
      document.activeElement !== document.documentElement
        ? document.activeElement
        : null;
    fallbackFocusRef.current =
      activeEl && !activeEl.closest('[role="dialog"]') ? activeEl : null;
    selectedOnCloseRef.current = false;
    suppressRestoreFocusOnCloseRef.current = false;
    setOpenedContextKey(contextKeyRef.current);
    setMounted(true);
    setOpen(true);
  }, []);

  const handleOpenChange = useCallback((nextOpen: boolean) => {
    if (!nextOpen) {
      setOpen(false);
      return;
    }
    if (!visibleRef.current) return;
    setOpenedContextKey(contextKeyRef.current);
    setOpen(true);
  }, []);

  const handleSelectPrompt = useCallback(
    (prompt: QuickPromptItem) => {
      if (
        !visibleRef.current ||
        openedContextKeyRef.current !== contextKeyRef.current
      ) {
        setOpen(false);
        return;
      }
      selectedOnCloseRef.current = true;
      onStagePrompt?.(prompt.content);
      setOpen(false);
    },
    [onStagePrompt],
  );

  const handleRequireSignIn = useCallback(() => {
    suppressRestoreFocusOnCloseRef.current = true;
    setOpen(false);
    onRequireSignIn?.();
  }, [onRequireSignIn]);

  const handleCloseRestoreFocus = useCallback(() => {
    const selected = selectedOnCloseRef.current;
    const suppressRestore = suppressRestoreFocusOnCloseRef.current;
    selectedOnCloseRef.current = false;
    suppressRestoreFocusOnCloseRef.current = false;
    if (
      suppressRestore ||
      !visibleRef.current ||
      openedContextKeyRef.current !== contextKeyRef.current
    ) {
      return;
    }
    if (selected) {
      onFocusComposerAfterSelect?.();
      return;
    }
    if (triggerRef.current?.isConnected) {
      triggerRef.current.focus();
      return;
    }
    if (fallbackFocusRef.current?.isConnected) {
      fallbackFocusRef.current.focus();
      return;
    }
    onFocusComposerAfterSelect?.();
  }, [onFocusComposerAfterSelect]);

  const capabilitiesModal = mounted ? (
    <OverlayErrorBoundary open={effectiveOpen} onDismiss={() => handleOpenChange(false)}>
      <Suspense fallback={null}>
        <LazyQuickPromptLibraryModal
          open={effectiveOpen}
          initialMode="templates"
          templatesOnly={templatesOnly}
          onRequireSignIn={templatesOnly ? handleRequireSignIn : undefined}
          onOpenChange={handleOpenChange}
          onSelectPrompt={templatesOnly ? undefined : handleSelectPrompt}
          onCloseRestoreFocus={handleCloseRestoreFocus}
        />
      </Suspense>
    </OverlayErrorBoundary>
  ) : null;

  return {
    openCapabilitiesModal,
    preloadCapabilitiesModal,
    capabilitiesModal,
  };
}
