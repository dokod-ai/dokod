import { createContext, useCallback, useLayoutEffect, useRef, useState, type ReactNode, type RefCallback } from "react";
import { DOKOD_EASE, prefersReducedMotion } from "@dokod/ui-system/motion";
import { isBootLoaderActive, onBootLoaderFinished } from "../../../host/bootLoader";
import {
  clearPendingSignInReveal,
  peekPendingSignInReveal,
} from "../../../shared/signedOutAssistantDraft";

const ITEM_DURATION = 220;
const STAGGER = 35;
const MAX_DELAY = 380 - ITEM_DURATION;

export const NavigationSession = createContext<{
  authenticated: boolean;
  hideCompanionRail?: boolean;
  pendingCompanionRailExpand?: boolean;
  consumeCompanionRailExpand?: () => void;
  railRef?: RefCallback<HTMLElement>;
}>({ authenticated: false, hideCompanionRail: false, pendingCompanionRailExpand: false });

export function WorkbenchNavigationSession({
  phase,
  children,
}: {
  phase: "loading" | "signed-out" | "ready" | "error" | "upgrade-required";
  children: ReactNode;
}) {
  const initialPendingRevealRef = useRef<boolean | null>(null);
  if (initialPendingRevealRef.current === null) {
    initialPendingRevealRef.current = phase === "loading" && peekPendingSignInReveal();
  }
  const initialPendingReveal = initialPendingRevealRef.current;

  const wasSignedOut = useRef(initialPendingReveal);
  const revealArmed = useRef(false);
  const startedAt = useRef<number | null>(null);
  const [lastStablePhase, setLastStablePhase] = useState(
    initialPendingReveal ? "signed-out" : phase,
  );
  const [pendingCompanionRailExpand, setPendingCompanionRailExpand] = useState(false);

  if (phase !== "loading" && phase !== lastStablePhase) {
    if (phase === "ready" && lastStablePhase === "signed-out") {
      setPendingCompanionRailExpand(true);
    } else if (phase !== "ready") {
      setPendingCompanionRailExpand(false);
    }
    setLastStablePhase(phase);
  }

  // The rail ref attaches before this layout effect. Keep the last confirmed
  // guest through the email login recheck (and OAuth reload return), but never
  // queue a reveal for later.
  useLayoutEffect(() => {
    if (phase !== "loading") {
      clearPendingSignInReveal();
      wasSignedOut.current = phase === "signed-out";
    }
    if (phase !== "ready") {
      revealArmed.current = false;
      startedAt.current = null;
    }
  }, [phase]);

  const attach = useCallback<RefCallback<HTMLElement>>((rail) => {
    if (!rail || (!wasSignedOut.current && !revealArmed.current && startedAt.current === null)) return;
    if (!rail.animate || prefersReducedMotion() || document.hidden || rail.checkVisibility?.({ visibilityProperty: true }) === false) {
      revealArmed.current = false;
      startedAt.current = null;
      return;
    }
    if (isBootLoaderActive() && startedAt.current === null) {
      revealArmed.current = true;
      const cancelHold = holdNavigationHidden(rail);
      let cancelReveal: (() => void) | undefined;
      let disposed = false;
      const stopBootWait = onBootLoaderFinished(() => {
        if (disposed) return;
        cancelHold();
        revealArmed.current = false;
        if (
          !rail.isConnected ||
          prefersReducedMotion() ||
          document.hidden ||
          rail.checkVisibility?.({ visibilityProperty: true }) === false
        ) {
          return;
        }
        const now = Number(document.timeline.currentTime);
        startedAt.current ??= now;
        const elapsed = now - startedAt.current;
        if (elapsed >= ITEM_DURATION + MAX_DELAY) return;
        cancelReveal = revealNavigation(rail, elapsed);
      });
      return () => {
        disposed = true;
        stopBootWait();
        cancelHold();
        cancelReveal?.();
      };
    }
    revealArmed.current = false;
    // The loading shell and workbench can mount different rails in one frame.
    // Share the animation clock so the handoff neither skips frames nor restarts.
    const now = Number(document.timeline.currentTime);
    startedAt.current ??= now;
    const elapsed = now - startedAt.current;
    if (elapsed >= ITEM_DURATION + MAX_DELAY) return;
    return revealNavigation(rail, elapsed);
  }, []);

  const consumeCompanionRailExpand = useCallback(() => {
    setPendingCompanionRailExpand(false);
  }, []);

  const authenticated = phase === "ready";
  const hideCompanionRail =
    phase === "signed-out" || (phase === "loading" && lastStablePhase === "signed-out");
  return (
    <NavigationSession
      value={{
        authenticated,
        hideCompanionRail,
        pendingCompanionRailExpand,
        consumeCompanionRailExpand,
        railRef: authenticated ? attach : undefined,
      }}
    >
      {children}
    </NavigationSession>
  );
}

function collectRevealTargets(rail: HTMLElement) {
  const items = rail.querySelectorAll<HTMLElement>('.dokod-navigation-item:not([data-surface="home"])');
  const chrome = rail.querySelectorAll<HTMLElement>(".dokod-navigation-items [role=separator]");
  const actions = rail.querySelector<HTMLElement>(".dokod-navigation-account-actions");
  return { items, chrome, actions };
}

function holdNavigationHidden(rail: HTMLElement) {
  const animations: Animation[] = [];
  const hold = (element: HTMLElement) => {
    if (!element.animate) return;
    animations.push(
      element.animate([{ opacity: 0 }, { opacity: 0 }], {
        duration: 1,
        fill: "forwards",
      }),
    );
  };
  const { items, chrome, actions } = collectRevealTargets(rail);
  items.forEach(hold);
  chrome.forEach(hold);
  if (actions) hold(actions);
  return () => animations.forEach(animation => animation.cancel());
}

function revealNavigation(rail: HTMLElement, elapsed: number) {
  const animations: Animation[] = [];
  const enter = (element: HTMLElement, index: number, slide = false) => {
    const delay = Math.min(index * STAGGER, MAX_DELAY);
    const duration = slide ? ITEM_DURATION : 180;
    if (elapsed >= delay + duration) return;
    const animation = element.animate(
      slide
        ? [{ opacity: 0, transform: "translateY(-4px)" }, { opacity: 1, transform: "translateY(0)" }]
        : [{ opacity: 0 }, {}],
      { duration, delay, easing: `cubic-bezier(${DOKOD_EASE.outQuart})`, fill: "backwards" },
    );
    animation.currentTime = elapsed;
    animations.push(animation);
  };

  const { items, chrome, actions } = collectRevealTargets(rail);
  items.forEach((item, index) => enter(item, index, true));
  chrome.forEach(element => enter(element, 1));
  if (actions) enter(actions, Math.max(0, items.length - 1));
  return () => animations.forEach(animation => animation.cancel());
}
