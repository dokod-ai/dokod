import {
  normalizeHomeRightRailTabOrder,
  type HomeRightRailPrimaryTab,
  type HomeRightRailTabOrder,
} from "../../../shared/assistantBootPrefs";

export type AssistantPrimaryRail = HomeRightRailPrimaryTab;
export type AssistantRail = AssistantPrimaryRail | "outputs";
export type AssistantPanelTabOrder = HomeRightRailTabOrder;

export const ASSISTANT_HOME_LAYOUT_STORAGE_KEY = "dokod.assistant.home-layout";
export const ASSISTANT_RAIL_DOCK_MIN_COLUMN_WIDTH = 440 + 300;
export const RIGHT_RAIL_TAB_DRAG_THRESHOLD_PX = 5;
export const RIGHT_RAIL_TAB_SWAP_THRESHOLD_RATIO = 0.55;

export interface StoredAssistantLayoutPreferences {
  activeTab?: AssistantRail;
  activePanelTab?: AssistantRail;
  panelTabOrder?: AssistantRail[];
  panelWidth?: number;
  panelCustomWidth?: boolean;
  waitingTasksCollapsed?: boolean;
  activeTasksCollapsed?: boolean;
  completedTasksCollapsed?: boolean;
}

export type HomeTaskSectionKind = "waiting" | "active" | "completed";

export interface HomeTaskSectionsCollapsedState {
  readonly waiting: boolean;
  readonly active: boolean;
  readonly completed: boolean;
}

type ReadableStorage = Pick<Storage, "getItem">;
type WritableStorage = Pick<Storage, "getItem" | "setItem">;

function defaultStorage(): Storage | null {
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null;
  }
}

export function readRawAssistantLayoutPreferences(
  storage: ReadableStorage | null = defaultStorage(),
): StoredAssistantLayoutPreferences | null {
  if (!storage) return null;
  try {
    const parsed = JSON.parse(storage.getItem(ASSISTANT_HOME_LAYOUT_STORAGE_KEY) ?? "null");
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as StoredAssistantLayoutPreferences)
      : null;
  } catch {
    return null;
  }
}

export function normalizeAssistantPanelTabOrder(raw: unknown): AssistantPanelTabOrder {
  return normalizeHomeRightRailTabOrder(raw);
}

export function resolveRightRailVisibleTabs(
  order: readonly AssistantRail[],
  includeOutputs: boolean,
): readonly AssistantRail[] {
  const normalized = normalizeAssistantPanelTabOrder(order);
  return includeOutputs ? [normalized[0], normalized[1], "outputs"] : normalized;
}

export function swapAssistantPanelTabOrder(
  order: readonly AssistantRail[],
): AssistantPanelTabOrder {
  const [first, second] = normalizeAssistantPanelTabOrder(order);
  return [second, first];
}

export function readAssistantPanelTabOrder(
  storage: ReadableStorage | null = defaultStorage(),
): AssistantPanelTabOrder {
  return normalizeAssistantPanelTabOrder(
    readRawAssistantLayoutPreferences(storage)?.panelTabOrder,
  );
}

export function writeAssistantPanelTabOrder(
  panelTabOrder: readonly AssistantRail[],
  storage: WritableStorage | null = defaultStorage(),
): AssistantPanelTabOrder {
  const normalized = normalizeAssistantPanelTabOrder(panelTabOrder);
  if (!storage) return normalized;
  try {
    const saved = readRawAssistantLayoutPreferences(storage) ?? {};
    storage.setItem(
      ASSISTANT_HOME_LAYOUT_STORAGE_KEY,
      JSON.stringify({ ...saved, panelTabOrder: [...normalized] }),
    );
  } catch {
    // Keep the current view usable if storage is blocked.
  }
  return normalized;
}

export function readAssistantPanelTab(
  storage: ReadableStorage | null = defaultStorage(),
  options?: { readonly allowOutputs?: boolean },
): AssistantRail {
  const saved = readRawAssistantLayoutPreferences(storage);
  if (options?.allowOutputs && saved?.activePanelTab === "outputs") {
    return "outputs";
  }
  if (saved?.activePanelTab === "tasks" || saved?.activePanelTab === "inbox") {
    return saved.activePanelTab;
  }
  return readAssistantPanelTabOrder(storage)[0];
}

export function writeAssistantPanelTab(
  activePanelTab: AssistantRail,
  storage: WritableStorage | null = defaultStorage(),
): void {
  if (!storage) return;
  try {
    const saved = readRawAssistantLayoutPreferences(storage) ?? {};
    storage.setItem(
      ASSISTANT_HOME_LAYOUT_STORAGE_KEY,
      JSON.stringify({ ...saved, activePanelTab }),
    );
  } catch {
    // Keep the current view usable if storage is blocked.
  }
}

export function writeWaitingTasksCollapsed(
  waitingTasksCollapsed: boolean,
  storage: WritableStorage | null = defaultStorage(),
): void {
  if (!storage) return;
  try {
    const saved = readRawAssistantLayoutPreferences(storage) ?? {};
    storage.setItem(
      ASSISTANT_HOME_LAYOUT_STORAGE_KEY,
      JSON.stringify({ ...saved, waitingTasksCollapsed }),
    );
  } catch {
    // Keep the current view usable if storage is blocked.
  }
}

export function writeActiveTasksCollapsed(
  activeTasksCollapsed: boolean,
  storage: WritableStorage | null = defaultStorage(),
): void {
  if (!storage) return;
  try {
    const saved = readRawAssistantLayoutPreferences(storage) ?? {};
    storage.setItem(
      ASSISTANT_HOME_LAYOUT_STORAGE_KEY,
      JSON.stringify({ ...saved, activeTasksCollapsed }),
    );
  } catch {
    // Keep the current view usable if storage is blocked.
  }
}

export function writeCompletedTasksCollapsed(
  completedTasksCollapsed: boolean,
  storage: WritableStorage | null = defaultStorage(),
): void {
  if (!storage) return;
  try {
    const saved = readRawAssistantLayoutPreferences(storage) ?? {};
    storage.setItem(
      ASSISTANT_HOME_LAYOUT_STORAGE_KEY,
      JSON.stringify({ ...saved, completedTasksCollapsed }),
    );
  } catch {
    // Keep the current view usable if storage is blocked.
  }
}

export function readHomeTaskSectionsCollapsed(
  storage: ReadableStorage | null = defaultStorage(),
): HomeTaskSectionsCollapsedState {
  const saved = readRawAssistantLayoutPreferences(storage);
  return {
    waiting: saved?.waitingTasksCollapsed === true,
    active: saved?.activeTasksCollapsed === true,
    completed: saved?.completedTasksCollapsed === true,
  };
}

export function toggleHomeTaskSectionCollapsed(
  current: HomeTaskSectionsCollapsedState,
  section: HomeTaskSectionKind,
  storage: WritableStorage | null = defaultStorage(),
): HomeTaskSectionsCollapsedState {
  if (section === "waiting") {
    const next = !current.waiting;
    writeWaitingTasksCollapsed(next, storage);
    return { waiting: next, active: current.active, completed: current.completed };
  }
  if (section === "active") {
    const next = !current.active;
    writeActiveTasksCollapsed(next, storage);
    return { waiting: current.waiting, active: next, completed: current.completed };
  }
  const next = !current.completed;
  writeCompletedTasksCollapsed(next, storage);
  return { waiting: current.waiting, active: current.active, completed: next };
}

export function revealHomeTaskSectionEphemerally(
  current: HomeTaskSectionsCollapsedState,
  section: HomeTaskSectionKind,
): HomeTaskSectionsCollapsedState {
  if (section === "waiting") {
    return current.waiting ? { waiting: false, active: current.active, completed: current.completed } : current;
  }
  if (section === "active") {
    return current.active ? { waiting: current.waiting, active: false, completed: current.completed } : current;
  }
  return current.completed ? { waiting: current.waiting, active: current.active, completed: false } : current;
}

export function resolveRightRailTabSliderIndex(
  order: readonly AssistantRail[],
  activeTab: AssistantRail,
  includeOutputs = false,
): 0 | 1 | 2 {
  if (includeOutputs && activeTab === "outputs") return 2;
  const normalized = normalizeAssistantPanelTabOrder(order);
  return normalized[1] === activeTab ? 1 : 0;
}

export type RightRailTabKeyAction =
  | { readonly type: "none" }
  | { readonly type: "select"; readonly tab: AssistantRail; readonly changed: boolean };

export function resolveRightRailTabKeyAction(
  order: readonly AssistantRail[],
  currentTab: AssistantRail,
  { key, altKey, ctrlKey, metaKey }: Pick<KeyboardEvent, "key" | "altKey" | "ctrlKey" | "metaKey">,
  includeOutputs = false,
): RightRailTabKeyAction {
  if (altKey || ctrlKey || metaKey) return { type: "none" };
  const visibleTabs = resolveRightRailVisibleTabs(order, includeOutputs);
  if (visibleTabs.length <= 2) {
    let targetIndex: 0 | 1 | null = null;
    if (key === "ArrowLeft" || key === "Home") {
      targetIndex = 0;
    } else if (key === "ArrowRight" || key === "End") {
      targetIndex = 1;
    }
    if (targetIndex === null) return { type: "none" };
    const targetTab = visibleTabs[targetIndex]!;
    return {
      type: "select",
      tab: targetTab,
      changed: targetTab !== currentTab,
    };
  }

  const currentIndex = Math.max(0, visibleTabs.indexOf(currentTab));
  let targetIndex: number | null = null;
  if (key === "ArrowLeft") {
    targetIndex = Math.max(0, currentIndex - 1);
  } else if (key === "ArrowRight") {
    targetIndex = Math.min(visibleTabs.length - 1, currentIndex + 1);
  } else if (key === "Home") {
    targetIndex = 0;
  } else if (key === "End") {
    targetIndex = visibleTabs.length - 1;
  }

  if (targetIndex === null) return { type: "none" };
  const targetTab = visibleTabs[targetIndex]!;
  return {
    type: "select",
    tab: targetTab,
    changed: targetTab !== currentTab,
  };
}

export interface RightRailTabDragSession {
  readonly tab: AssistantPrimaryRail;
  readonly pointerId: number;
  readonly startClientX: number;
  readonly startClientY: number;
  readonly anchorClientX: number;
  readonly slotIndex: 0 | 1;
  readonly pitchPx: number;
  readonly active: boolean;
  readonly cancelledByVertical: boolean;
  readonly offsetX: number;
}

export interface RightRailTabDragStep {
  readonly session: RightRailTabDragSession;
  readonly activated: boolean;
  readonly swapped: boolean;
  readonly nextOrder?: AssistantPanelTabOrder;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export function beginRightRailTabDrag(params: {
  readonly tab: AssistantPrimaryRail;
  readonly pointerId: number;
  readonly clientX: number;
  readonly clientY: number;
  readonly slotIndex: 0 | 1;
  readonly pitchPx: number;
}): RightRailTabDragSession {
  return {
    tab: params.tab,
    pointerId: params.pointerId,
    startClientX: params.clientX,
    startClientY: params.clientY,
    anchorClientX: params.clientX,
    slotIndex: params.slotIndex,
    pitchPx: Math.max(0, params.pitchPx),
    active: false,
    cancelledByVertical: false,
    offsetX: 0,
  };
}

export function stepRightRailTabDrag(
  session: RightRailTabDragSession,
  order: readonly AssistantRail[],
  pointer: { readonly clientX: number; readonly clientY: number },
): RightRailTabDragStep {
  if (session.cancelledByVertical) {
    return { session, activated: false, swapped: false };
  }

  let activated = false;
  if (!session.active) {
    const rawDx = pointer.clientX - session.startClientX;
    const rawDy = pointer.clientY - session.startClientY;
    if (
      Math.abs(rawDy) >= RIGHT_RAIL_TAB_DRAG_THRESHOLD_PX &&
      Math.abs(rawDy) > Math.abs(rawDx)
    ) {
      return {
        session: { ...session, cancelledByVertical: true },
        activated: false,
        swapped: false,
      };
    }
    if (Math.abs(rawDx) < RIGHT_RAIL_TAB_DRAG_THRESHOLD_PX) {
      return { session, activated: false, swapped: false };
    }
    activated = true;
  }

  const pitchPx = session.pitchPx;
  const rawOffset = pointer.clientX - session.anchorClientX;
  const minOffset = session.slotIndex === 0 ? 0 : -pitchPx;
  const maxOffset = session.slotIndex === 0 ? pitchPx : 0;
  const clampedOffset = clamp(rawOffset, minOffset, maxOffset);

  const swapThreshold = pitchPx * RIGHT_RAIL_TAB_SWAP_THRESHOLD_RATIO;
  if (pitchPx > 0 && session.slotIndex === 0 && clampedOffset >= swapThreshold) {
    const nextOrder = swapAssistantPanelTabOrder(order);
    const visualOffsetAfterSwap = clamp(clampedOffset - pitchPx, -pitchPx, 0);
    return {
      session: {
        ...session,
        active: true,
        slotIndex: 1,
        anchorClientX: pointer.clientX - visualOffsetAfterSwap,
        offsetX: visualOffsetAfterSwap,
      },
      activated,
      swapped: true,
      nextOrder,
    };
  }

  if (pitchPx > 0 && session.slotIndex === 1 && clampedOffset <= -swapThreshold) {
    const nextOrder = swapAssistantPanelTabOrder(order);
    const visualOffsetAfterSwap = clamp(clampedOffset + pitchPx, 0, pitchPx);
    return {
      session: {
        ...session,
        active: true,
        slotIndex: 0,
        anchorClientX: pointer.clientX - visualOffsetAfterSwap,
        offsetX: visualOffsetAfterSwap,
      },
      activated,
      swapped: true,
      nextOrder,
    };
  }

  return {
    session: {
      ...session,
      active: true,
      offsetX: clampedOffset,
    },
    activated,
    swapped: false,
  };
}

export function isRightRailDragPointerPressed(pointer: {
  readonly pointerType?: string;
  readonly buttons?: number;
}): boolean {
  if (pointer.pointerType === "mouse" && typeof pointer.buttons === "number") {
    return (pointer.buttons & 1) === 1;
  }
  return true;
}

export function resolveRightRailDragSliderX(session: RightRailTabDragSession): number {
  return session.slotIndex * session.pitchPx + session.offsetX;
}
