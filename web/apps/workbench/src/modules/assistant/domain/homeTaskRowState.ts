import type { HomeTaskStatus } from "./homeTaskPeek";

export type HomeTaskLeadingStatus = "waiting" | "failed" | "unread-done" | null;

export type HomeTaskLeadingWorkspaceLocation = "cloud" | "local";

export type HomeTaskLeadingRestingIcon =
  | "waiting"
  | "failed"
  | "unread-done"
  | "workspace-cloud"
  | "workspace-local"
  | "fallback";

export interface HomeTaskRowStateInput {
  readonly status: HomeTaskStatus;
  readonly unreadDone: boolean;
  readonly peekRead: boolean;
  readonly workspaceLocation?: HomeTaskLeadingWorkspaceLocation | null;
  readonly showPinnedIndicator: boolean;
  readonly hasPullRequests: boolean;
  readonly hasRunningElapsed: boolean;
  readonly hasTimeLabel: boolean;
  readonly hasTrailAction: boolean;
}

export interface HomeTaskRowState {
  readonly isUnreadDone: boolean;
  readonly leadingStatus: HomeTaskLeadingStatus;
  readonly leadingRestingIcon: HomeTaskLeadingRestingIcon;
  readonly hasRunningTime: boolean;
  readonly hasStoppingStatus: boolean;
  readonly hasTrailStatus: boolean;
  readonly showTrailSlot: boolean;
  readonly hasStaticTrail: boolean;
  readonly isTrailOverlay: boolean;
  /** True when hover actions take the place of the pin. Beside a PR badge they keep a place of their own, so it never moves. */
  readonly isTrailSlotOverlay: boolean;
  readonly showTrail: boolean;
}

export interface HomeTaskUnreadDismissInput {
  readonly status: HomeTaskStatus;
  readonly unreadDone: boolean;
  readonly peekRead: boolean;
}

/**
 * Only unread completed rows (`done` with an unacknowledged blue dot) are dismissed on hover.
 * Waiting, failed, running, and already-read rows must never have their status cleared by hover.
 */
export function shouldDismissHomeTaskUnreadOnHover(input: HomeTaskUnreadDismissInput): boolean {
  return input.status === "done" && Boolean(input.unreadDone && !input.peekRead);
}

/**
 * Resolves the high-priority status indicator for the leading slot, or `null` when the row
 * should fall back to its workspace location (or neutral fallback) icon.
 * A waiting row shows a muted clock icon (`waiting` -> `later` styling) alongside its second-line
 * waiting reason so it stands out from ordinary rows without competing with Needs You.
 * Running rows intentionally fall back to the workspace icon because the active section
 * header already shows the running equalizer and the trailing slot shows elapsed time.
 */
export function resolveHomeTaskLeadingStatus(
  input: HomeTaskUnreadDismissInput,
): HomeTaskLeadingStatus {
  if (input.status === "waiting") return "waiting";
  if (input.status === "failed") return "failed";
  if (shouldDismissHomeTaskUnreadOnHover(input)) return "unread-done";
  return null;
}

/**
 * Resolves the resting (non-hover) icon for the merged single leading slot:
 * high-priority status (waiting / failed / unread-done) > workspace location (local / cloud) > fallback.
 */
export function resolveHomeTaskLeadingRestingIcon(
  input: HomeTaskUnreadDismissInput & { readonly workspaceLocation?: HomeTaskLeadingWorkspaceLocation | null },
): HomeTaskLeadingRestingIcon {
  const leadingStatus = resolveHomeTaskLeadingStatus(input);
  if (leadingStatus !== null) return leadingStatus;
  if (input.workspaceLocation === "local") return "workspace-local";
  if (input.workspaceLocation === "cloud") return "workspace-cloud";
  return "fallback";
}

/**
 * Resolves the leading-slot indicator and trailing-slot layout for a single Home task row.
 *
 * Leading slot priority at rest: waiting / failed / unread-done > workspace-local / workspace-cloud > fallback.
 * Hover or focus swaps the slot to the locate button, which the row always mounts.
 * The trail holds the pin, the PR badge, then the slot at the end of the row: running elapsed time,
 * swapped on hover for the actions (stop / archive / restore), which so line up in every row.
 */
export function resolveHomeTaskRowState(input: HomeTaskRowStateInput): HomeTaskRowState {
  const isUnreadDone = shouldDismissHomeTaskUnreadOnHover(input);
  const leadingStatus = resolveHomeTaskLeadingStatus(input);
  const leadingRestingIcon = resolveHomeTaskLeadingRestingIcon(input);

  const hasRunningTime =
    input.status === "running" && (input.hasRunningElapsed || input.hasTimeLabel);
  const hasStoppingStatus = input.status === "stopping";
  const hasTrailStatus = hasRunningTime || hasStoppingStatus;
  const showTrailSlot = hasTrailStatus || input.hasTrailAction;
  const hasStaticTrail =
    input.showPinnedIndicator ||
    input.hasPullRequests ||
    hasTrailStatus;
  const isTrailOverlay = !hasStaticTrail && input.hasTrailAction;
  const isTrailSlotOverlay =
    hasStaticTrail && !hasTrailStatus && !input.hasPullRequests && input.hasTrailAction;
  const showTrail = hasStaticTrail || input.hasTrailAction;

  return {
    isUnreadDone,
    leadingStatus,
    leadingRestingIcon,
    hasRunningTime,
    hasStoppingStatus,
    hasTrailStatus,
    showTrailSlot,
    hasStaticTrail,
    isTrailOverlay,
    isTrailSlotOverlay,
    showTrail,
  };
}
