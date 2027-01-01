import {
  WEB_PREVIEW_AUTO_COLLAPSE_MIN_COLUMN_WIDTH,
  resolveTargetLeftRailWidth,
} from "../../shared/companionLayoutGeometry";

export interface RailCollapseState {
  /** Persisted user preference (mirrors `dokod.workbench.rail-collapsed`). */
  readonly storedCollapsed: boolean;
  /** True while a wide panel (Web Preview) requests temporary narrow-screen rail collapse. */
  readonly autoCollapseRequested: boolean;
  /**
   * True once the user manually toggles or drags the rail during an active auto-collapse request.
   * Respects the manual choice and disables auto-restore until the request clears.
   */
  readonly manualOverrideActive: boolean;
  /**
   * Set when the panel that asked for the auto-collapse closed: the rail comes back in place
   * instead of gliding in. The next manual toggle or auto-collapse request drops it.
   */
  readonly restoredByPanelClose?: boolean;
}

export interface RailCollapseEnvironment {
  readonly isCompactViewport: boolean;
  readonly workbenchWidth: number;
  readonly minExpandedColumnWidth?: number;
}

export interface ResolvedRailCollapse {
  readonly railCollapsed: boolean;
  readonly autoCollapsed: boolean;
  readonly targetRailWidth: number;
  readonly workbenchColumnWidth: number;
}

export function createInitialRailCollapseState(storedCollapsed: boolean): RailCollapseState {
  return {
    storedCollapsed,
    autoCollapseRequested: false,
    manualOverrideActive: false,
  };
}

/**
 * Checks whether the available workbench column with an *expanded* left rail is narrower
 * than `minExpandedColumnWidth` (768 + 440 = 1208px by default). Using the expanded rail width
 * avoids oscillating once the rail temporarily collapses to 62px.
 */
export function shouldAutoCollapseRailForNarrowColumn(env: RailCollapseEnvironment): boolean {
  if (env.isCompactViewport || env.workbenchWidth <= 0) return false;
  const threshold = env.minExpandedColumnWidth ?? WEB_PREVIEW_AUTO_COLLAPSE_MIN_COLUMN_WIDTH;
  const expandedColumnWidth = Math.max(
    0,
    env.workbenchWidth - resolveTargetLeftRailWidth(env.workbenchWidth, false),
  );
  return expandedColumnWidth < threshold;
}

export function resolveRailCollapse(
  state: RailCollapseState,
  env: RailCollapseEnvironment,
): ResolvedRailCollapse {
  const autoCollapsed =
    state.autoCollapseRequested &&
    !state.manualOverrideActive &&
    !state.storedCollapsed &&
    shouldAutoCollapseRailForNarrowColumn(env);
  const railCollapsed = env.isCompactViewport || state.storedCollapsed || autoCollapsed;
  const targetRailWidth = resolveTargetLeftRailWidth(env.workbenchWidth, railCollapsed);
  const workbenchColumnWidth =
    env.workbenchWidth > 0 ? Math.max(0, env.workbenchWidth - targetRailWidth) : 0;

  return {
    railCollapsed,
    autoCollapsed,
    targetRailWidth,
    workbenchColumnWidth,
  };
}

/**
 * Updates whether a wide panel (e.g. Web Preview) requests temporary narrow-desktop rail collapse.
 * Never mutates `storedCollapsed`; clearing the request also clears any session manual override.
 */
export function setRailAutoCollapseRequested(
  state: RailCollapseState,
  requested: boolean,
  panelClosed = false,
): RailCollapseState {
  if (!requested) {
    if (!state.autoCollapseRequested && !state.manualOverrideActive) return state;
    return {
      storedCollapsed: state.storedCollapsed,
      autoCollapseRequested: false,
      manualOverrideActive: false,
      ...(panelClosed ? { restoredByPanelClose: true } : {}),
    };
  }
  if (state.autoCollapseRequested) return state;
  return {
    storedCollapsed: state.storedCollapsed,
    autoCollapseRequested: true,
    manualOverrideActive: false,
  };
}

/**
 * Applies an explicit manual rail collapse/expand action from the user.
 * Cancels any active temporary auto-collapse override for the current wide-panel session
 * and returns the persisted flag to save.
 */
export function applyManualRailCollapse(
  state: RailCollapseState,
  collapsed: boolean,
): { readonly state: RailCollapseState; readonly persistedCollapsed: boolean } {
  const nextManualOverride = state.autoCollapseRequested;
  const next: RailCollapseState =
    state.storedCollapsed === collapsed && state.manualOverrideActive === nextManualOverride
      ? state
      : {
          storedCollapsed: collapsed,
          autoCollapseRequested: state.autoCollapseRequested,
          manualOverrideActive: nextManualOverride,
        };
  return { state: next, persistedCollapsed: collapsed };
}

/**
 * Toggles the desktop rail state from what the user currently sees (including any active
 * temporary auto-collapse), then records the result as a manual preference.
 */
export function applyManualRailToggle(
  state: RailCollapseState,
  env: RailCollapseEnvironment,
): { readonly state: RailCollapseState; readonly persistedCollapsed: boolean } {
  const resolved = resolveRailCollapse(state, env);
  const currentDesktopCollapsed = state.storedCollapsed || resolved.autoCollapsed;
  return applyManualRailCollapse(state, !currentDesktopCollapsed);
}
