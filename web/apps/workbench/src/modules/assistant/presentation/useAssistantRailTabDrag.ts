import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type Dispatch,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type SetStateAction,
} from "react";
import { prefersReducedMotion } from "@dokod/ui-system/motion";
import { playUiSound } from "@dokod/ui-system/sound";
import { isImeKeyboardEvent } from "@dokod/ui-system/utils";
import {
  ASSISTANT_HOME_LAYOUT_STORAGE_KEY,
  beginRightRailTabDrag,
  isRightRailDragPointerPressed,
  readAssistantPanelTabOrder,
  resolveRightRailDragSliderX,
  resolveRightRailTabKeyAction,
  stepRightRailTabDrag,
  writeAssistantPanelTabOrder,
  type AssistantPanelTabOrder,
  type AssistantPrimaryRail,
  type AssistantRail,
  type RightRailTabDragSession,
} from "../domain/rightRailTabOrder";

const STORAGE_KEY = ASSISTANT_HOME_LAYOUT_STORAGE_KEY;

export function useAssistantRailTabDrag({
  tabOrder,
  setTabOrder,
  effectiveTab,
  hasOutputs,
  loading,
  commitActiveTab,
}: {
  tabOrder: AssistantPanelTabOrder;
  setTabOrder: Dispatch<SetStateAction<AssistantPanelTabOrder>>;
  effectiveTab: AssistantRail;
  hasOutputs: boolean;
  loading: boolean;
  commitActiveTab: (nextTab: AssistantRail) => void;
}) {
  const pillBarRef = useRef<HTMLDivElement>(null);
  const pillTabRefs = useRef<Partial<Record<AssistantRail, HTMLButtonElement | null>>>({});
  const pillSliderRef = useRef<HTMLSpanElement>(null);
  const tabDragRef = useRef<RightRailTabDragSession | null>(null);
  const suppressTabClickRef = useRef(false);
  const clearSuppressTabClickTimerRef = useRef<number | null>(null);
  const pendingTabFlipRef = useRef<Partial<Record<AssistantRail, number>> | null>(null);
  const cleanupWindowTabDragListenersRef = useRef<(() => void) | null>(null);
  const pendingTabSettleRef = useRef<{
    tab: AssistantRail;
    offsetX: number;
    sliderX: number | null;
  } | null>(null);
  const [draggingTab, setDraggingTab] = useState<AssistantPrimaryRail | null>(null);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const handleStorage = (event: StorageEvent) => {
      if (event.key !== null && event.key !== STORAGE_KEY) return;
      const nextOrder = readAssistantPanelTabOrder();
      setTabOrder((current) =>
        current[0] === nextOrder[0] && current[1] === nextOrder[1] ? current : nextOrder,
      );
    };
    window.addEventListener("storage", handleStorage);
    return () => window.removeEventListener("storage", handleStorage);
  }, []);

  const detachWindowTabDragListeners = useCallback(() => {
    cleanupWindowTabDragListenersRef.current?.();
    cleanupWindowTabDragListenersRef.current = null;
  }, []);

  useEffect(() => {
    return () => {
      detachWindowTabDragListeners();
      if (clearSuppressTabClickTimerRef.current !== null && typeof window !== "undefined") {
        window.clearTimeout(clearSuppressTabClickTimerRef.current);
        clearSuppressTabClickTimerRef.current = null;
      }
    };
  }, [detachWindowTabDragListeners]);

  const clearTabDragInlineStyles = useCallback(() => {
    for (const tab of ["tasks", "inbox"] as const) {
      const btn = pillTabRefs.current[tab];
      if (!btn) continue;
      btn.style.transition = "";
      btn.style.transform = "";
    }
    const slider = pillSliderRef.current;
    if (slider) {
      slider.style.transition = "";
      slider.style.transform = "";
    }
  }, []);

  const paintActiveTabDrag = useCallback(
    (session: RightRailTabDragSession) => {
      const draggedButton = pillTabRefs.current[session.tab];
      if (draggedButton) {
        draggedButton.style.transition = "none";
        draggedButton.style.transform = `translate3d(${session.offsetX.toFixed(2)}px, 0, 0)`;
      }
      const slider = pillSliderRef.current;
      if (slider) {
        if (session.tab === effectiveTab) {
          const sliderX = resolveRightRailDragSliderX(session);
          slider.style.transition = "none";
          slider.style.transform = `translate3d(${sliderX.toFixed(2)}px, 0, 0)`;
        } else {
          slider.style.transition = "";
          slider.style.transform = "";
        }
      }
    },
    [effectiveTab],
  );

  useEffect(() => {
    if (!loading || !tabDragRef.current) return;
    detachWindowTabDragListeners();
    tabDragRef.current = null;
    pendingTabFlipRef.current = null;
    pendingTabSettleRef.current = null;
    clearTabDragInlineStyles();
    setDraggingTab(null);
  }, [clearTabDragInlineStyles, detachWindowTabDragListeners, loading]);

  useLayoutEffect(() => {
    const activeDrag = tabDragRef.current?.active ? tabDragRef.current : null;
    if (activeDrag) {
      paintActiveTabDrag(activeDrag);
    }

    const pendingFlip = pendingTabFlipRef.current;
    if (pendingFlip) {
      pendingTabFlipRef.current = null;
      const animatedButtons: HTMLButtonElement[] = [];
      for (const tab of tabOrder) {
        if (activeDrag && activeDrag.tab === tab) continue;
        const prevLeft = pendingFlip[tab];
        const btn = pillTabRefs.current[tab];
        if (prevLeft === undefined || !btn) continue;
        btn.style.transition = "none";
        btn.style.transform = "";
        const deltaX = prevLeft - btn.getBoundingClientRect().left;
        if (!prefersReducedMotion() && Math.abs(deltaX) > 0.5) {
          btn.style.transform = `translate3d(${deltaX.toFixed(2)}px, 0, 0)`;
          animatedButtons.push(btn);
        } else {
          btn.style.transition = "";
        }
      }
      if (animatedButtons.length > 0) {
        void animatedButtons[0].offsetWidth;
        for (const btn of animatedButtons) {
          btn.style.transition = "";
          btn.style.transform = "";
        }
      }
    }

    if (!activeDrag && draggingTab === null && pendingTabSettleRef.current) {
      const settle = pendingTabSettleRef.current;
      pendingTabSettleRef.current = null;
      const btn = pillTabRefs.current[settle.tab];
      const slider = settle.sliderX !== null ? pillSliderRef.current : null;
      if (btn && !prefersReducedMotion() && Math.abs(settle.offsetX) > 0.5) {
        btn.style.transition = "none";
        btn.style.transform = `translate3d(${settle.offsetX.toFixed(2)}px, 0, 0)`;
        if (slider && settle.sliderX !== null) {
          slider.style.transition = "none";
          slider.style.transform = `translate3d(${settle.sliderX.toFixed(2)}px, 0, 0)`;
        }
        void btn.offsetWidth;
        btn.style.transition = "";
        btn.style.transform = "";
        if (slider) {
          slider.style.transition = "";
          slider.style.transform = "";
        }
      } else {
        if (btn) {
          btn.style.transition = "";
          btn.style.transform = "";
        }
        if (slider) {
          slider.style.transition = "";
          slider.style.transform = "";
        }
      }
    }
  }, [draggingTab, effectiveTab, paintActiveTabDrag, tabOrder]);

  const selectPillTab = useCallback(
    (nextTab: AssistantRail) => {
      if (loading || nextTab === effectiveTab) return;
      playUiSound("tick");
      commitActiveTab(nextTab);
    },
    [commitActiveTab, effectiveTab, loading],
  );

  const handlePillTabClick = useCallback(
    (tab: AssistantRail) => {
      if (suppressTabClickRef.current) {
        suppressTabClickRef.current = false;
        return;
      }
      selectPillTab(tab);
    },
    [selectPillTab],
  );

  const handlePillTabKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLButtonElement>, tab: AssistantRail) => {
      if (loading || event.defaultPrevented || isImeKeyboardEvent(event)) return;
      const action = resolveRightRailTabKeyAction(tabOrder, tab, event, hasOutputs);
      if (action.type === "none") return;
      event.preventDefault();
      pillTabRefs.current[action.tab]?.focus();
      if (action.changed) {
        selectPillTab(action.tab);
      }
    },
    [hasOutputs, loading, selectPillTab, tabOrder],
  );

  const finishPillTabDrag = useCallback(
    (pointerId?: number) => {
      const currentDrag = tabDragRef.current;
      if (!currentDrag) return;
      if (pointerId !== undefined && currentDrag.pointerId !== pointerId) return;
      detachWindowTabDragListeners();
      tabDragRef.current = null;
      if (!currentDrag.active) return;

      try {
        if (pillBarRef.current?.hasPointerCapture(currentDrag.pointerId)) {
          pillBarRef.current.releasePointerCapture(currentDrag.pointerId);
        }
      } catch {
        // Ignore if pointer capture was already released.
      }

      pendingTabSettleRef.current = {
        tab: currentDrag.tab,
        offsetX: currentDrag.offsetX,
        sliderX:
          currentDrag.tab === effectiveTab
            ? resolveRightRailDragSliderX(currentDrag)
            : null,
      };
      setDraggingTab(null);

      if (typeof window !== "undefined") {
        if (clearSuppressTabClickTimerRef.current !== null) {
          window.clearTimeout(clearSuppressTabClickTimerRef.current);
        }
        clearSuppressTabClickTimerRef.current = window.setTimeout(() => {
          clearSuppressTabClickTimerRef.current = null;
          suppressTabClickRef.current = false;
        }, 0);
      }
    },
    [detachWindowTabDragListeners, effectiveTab],
  );

  const handlePillTabPointerDown = useCallback(
    (event: ReactPointerEvent<HTMLButtonElement>, tab: AssistantRail) => {
      if (loading || tab === "outputs") return;
      if (event.pointerType === "mouse" && event.button !== 0) return;
      detachWindowTabDragListeners();
      if (clearSuppressTabClickTimerRef.current !== null && typeof window !== "undefined") {
        window.clearTimeout(clearSuppressTabClickTimerRef.current);
        clearSuppressTabClickTimerRef.current = null;
      }
      suppressTabClickRef.current = false;

      const leftBtn = pillTabRefs.current[tabOrder[0]];
      const rightBtn = pillTabRefs.current[tabOrder[1]];
      const currentBtn = pillTabRefs.current[tab];
      if (!leftBtn || !rightBtn || !currentBtn) return;

      const measuredPitch = rightBtn.offsetLeft - leftBtn.offsetLeft;
      const pitchPx = measuredPitch > 0 ? measuredPitch : currentBtn.offsetWidth + 2;
      const slotIndex: 0 | 1 = tabOrder[1] === tab ? 1 : 0;

      tabDragRef.current = beginRightRailTabDrag({
        tab,
        pointerId: event.pointerId,
        clientX: event.clientX,
        clientY: event.clientY,
        slotIndex,
        pitchPx,
      });

      if (typeof window !== "undefined") {
        const handleWindowPointerRelease = (windowEvent: PointerEvent) => {
          finishPillTabDrag(windowEvent.pointerId);
        };
        const handleWindowBlur = () => {
          finishPillTabDrag();
        };
        window.addEventListener("pointerup", handleWindowPointerRelease);
        window.addEventListener("pointercancel", handleWindowPointerRelease);
        window.addEventListener("blur", handleWindowBlur);
        cleanupWindowTabDragListenersRef.current = () => {
          window.removeEventListener("pointerup", handleWindowPointerRelease);
          window.removeEventListener("pointercancel", handleWindowPointerRelease);
          window.removeEventListener("blur", handleWindowBlur);
        };
      }
    },
    [detachWindowTabDragListeners, finishPillTabDrag, loading, tabOrder],
  );

  const handlePillBarPointerMove = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      const currentDrag = tabDragRef.current;
      if (!currentDrag || currentDrag.pointerId !== event.pointerId) {
        return;
      }

      if (!isRightRailDragPointerPressed(event)) {
        finishPillTabDrag(event.pointerId);
        return;
      }

      const step = stepRightRailTabDrag(currentDrag, tabOrder, {
        clientX: event.clientX,
        clientY: event.clientY,
      });
      tabDragRef.current = step.session;

      if (!step.session.active) return;

      if (step.activated) {
        suppressTabClickRef.current = true;
        try {
          pillBarRef.current?.setPointerCapture(event.pointerId);
        } catch {
          // Ignore when pointer capture is unavailable.
        }
        setDraggingTab(currentDrag.tab);
      }

      if (step.swapped && step.nextOrder) {
        const siblingTab: AssistantRail = currentDrag.tab === "tasks" ? "inbox" : "tasks";
        const siblingBtn = pillTabRefs.current[siblingTab];
        if (siblingBtn) {
          pendingTabFlipRef.current = {
            [siblingTab]: siblingBtn.getBoundingClientRect().left,
          };
        }
        playUiSound("tick");
        const normalized = writeAssistantPanelTabOrder(step.nextOrder);
        setTabOrder(normalized);
        return;
      }

      paintActiveTabDrag(step.session);
    },
    [finishPillTabDrag, paintActiveTabDrag, tabOrder],
  );

  const handlePillBarPointerEnd = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      finishPillTabDrag(event.pointerId);
    },
    [finishPillTabDrag],
  );

  return {
    pillBarRef,
    pillTabRefs,
    pillSliderRef,
    draggingTab,
    handlePillTabClick,
    handlePillTabKeyDown,
    handlePillTabPointerDown,
    handlePillBarPointerMove,
    handlePillBarPointerEnd,
  };
}
