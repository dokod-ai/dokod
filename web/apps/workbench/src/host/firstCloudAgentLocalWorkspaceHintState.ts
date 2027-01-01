import { isInstalled, type ManagedAgentState } from "../modules/agent-management/contract";
import { isLocalComputer, type ComputerRecord } from "../modules/computer-directory/contract";

export const FIRST_CLOUD_AGENT_LOCAL_WORKSPACE_HINT_DELAY_MS = 600;

const COVERING_PANEL_SELECTOR =
  '.dokod-assistant-rail[data-overlay="open"], [data-companion-visible="true"]';

const MODAL_DIALOG_CANDIDATE_SELECTOR =
  '[data-slot="dialog-content"], ' +
  '[data-slot="alert-dialog-content"], ' +
  '[role="dialog"][aria-modal="true"], ' +
  '[role="alertdialog"][aria-modal="true"]';

const HINT_BLOCKER_CANDIDATE_SELECTOR = `${COVERING_PANEL_SELECTOR}, ${MODAL_DIALOG_CANDIDATE_SELECTOR}`;
const HINT_BLOCKER_SELECTOR =
  `${COVERING_PANEL_SELECTOR}, :is(${MODAL_DIALOG_CANDIDATE_SELECTOR}):not([data-state="closed"])`;

export type AgentsByComputerMap = Readonly<
  Record<string, Readonly<Record<string, Pick<ManagedAgentState, "management">>>>
>;

export type FirstCloudAgentHintPhase =
  | "observing"
  | "armed"
  | "triggered"
  | "suppressed";

export type InitialManagementBaseline = "unknown" | "zero" | "nonzero";

export interface FirstCloudAgentHintTrackerState {
  readonly phase: FirstCloudAgentHintPhase;
  readonly initialManagementBaseline: InitialManagementBaseline;
  readonly shouldPersistDismiss: boolean;
}

export interface FirstCloudAgentHintObservation {
  readonly managementReady: boolean;
  /** The computer directory reflects a server read, not only the cached snapshot. */
  readonly directorySynced: boolean;
  /** Both computer kinds, from the computer directory. */
  readonly computers: readonly Pick<ComputerRecord, "computerId" | "kind">[];
  readonly agentsByComputer: AgentsByComputerMap;
  readonly dismissed: boolean;
}

export function initialFirstCloudAgentHintState(): FirstCloudAgentHintTrackerState {
  return {
    phase: "observing",
    initialManagementBaseline: "unknown",
    shouldPersistDismiss: false,
  };
}

export function countInstalledAgentsOnComputers(
  computers: readonly Pick<ComputerRecord, "computerId">[],
  agentsByComputer: AgentsByComputerMap,
): number {
  let count = 0;
  for (const computer of computers) {
    const entries = agentsByComputer[computer.computerId];
    if (!entries) continue;
    for (const entry of Object.values(entries)) {
      if (isInstalled(entry.management.state)) {
        count += 1;
      }
    }
  }
  return count;
}

export function hasAnyLocalWorkspace(
  computers: readonly Pick<ComputerRecord, "kind">[],
): boolean {
  return computers.some((computer) => isLocalComputer(computer.kind));
}

export function hasFloatingHintBlocker(): boolean {
  return document.body.querySelector(HINT_BLOCKER_SELECTOR) !== null;
}

function nodeTouchesHintBlocker(node: Node): boolean {
  if (!(node instanceof Element)) return false;
  if (node.matches(HINT_BLOCKER_CANDIDATE_SELECTOR)) return true;
  if (node.childElementCount === 0) return false;
  return node.querySelector(HINT_BLOCKER_CANDIDATE_SELECTOR) !== null;
}

const STREAMING_CHAT_CONTAINER_SELECTOR =
  ".chat-markdown, .chat-column__flow, .chat-list";

function isInsideStreamingChatContainer(node: Node | null): boolean {
  const element = node instanceof Element ? node : node?.parentElement ?? null;
  return element !== null && element.closest(STREAMING_CHAT_CONTAINER_SELECTOR) !== null;
}

/**
 * Filters DOM mutations so streaming message text/content updates inside `#root`
 * do not trigger global queries for panels and dialogs.
 */
export function recordsTouchHintBlocker(
  records: readonly MutationRecord[],
): boolean {
  for (let i = 0; i < records.length; i += 1) {
    const record = records[i]!;
    if (isInsideStreamingChatContainer(record.target)) {
      continue;
    }
    if (record.type === "attributes") {
      if (
        record.target instanceof Element &&
        (record.target.matches(MODAL_DIALOG_CANDIDATE_SELECTOR) ||
          record.attributeName === "data-overlay" ||
          record.attributeName === "data-companion-visible" ||
          record.attributeName === "role" ||
          record.attributeName === "aria-modal" ||
          record.attributeName === "data-slot")
      ) {
        return true;
      }
      continue;
    }
    if (record.type === "childList") {
      for (let j = 0; j < record.addedNodes.length; j += 1) {
        if (nodeTouchesHintBlocker(record.addedNodes[j]!)) return true;
      }
      for (let j = 0; j < record.removedNodes.length; j += 1) {
        if (nodeTouchesHintBlocker(record.removedNodes[j]!)) return true;
      }
    }
  }
  return false;
}

/**
 * Pure one-shot transition machine for the first-cloud-Agent local workspace hint:
 * - Waits for server-authoritative `managementReady` and `directorySynced` snapshots
 *   (never makes baseline or persistent-suppression decisions from stale IndexedDB cache).
 * - Records the first valid `agentManagement` baseline so a `1 -> 0 -> 1` sequence
 *   while the workspace directory is unavailable cannot be misclassified as a first install.
 * - Silently suppresses and marks handled whenever the authoritative workspace directory
 *   already has any local workspace.
 * - Triggers once on a live `0 -> >= 1` installed cloud Agent transition; additional cloud
 *   Agents finishing installation afterwards never re-trigger.
 * - Cancels (`triggered -> suppressed`) if the sole cloud Agent is uninstalled before or
 *   during presentation so "cloud Agent ready" never renders with 0 installed cloud Agents.
 */
export function advanceFirstCloudAgentHintState(
  prev: FirstCloudAgentHintTrackerState,
  obs: FirstCloudAgentHintObservation,
): FirstCloudAgentHintTrackerState {
  if (obs.dismissed) {
    if (prev.phase === "suppressed" && !prev.shouldPersistDismiss) {
      return prev;
    }
    return {
      phase: "suppressed",
      initialManagementBaseline: prev.initialManagementBaseline,
      shouldPersistDismiss: false,
    };
  }

  if (prev.phase === "suppressed") {
    return prev.shouldPersistDismiss
      ? { ...prev, shouldPersistDismiss: false }
      : prev;
  }

  if (obs.directorySynced && hasAnyLocalWorkspace(obs.computers)) {
    return {
      phase: "suppressed",
      initialManagementBaseline: prev.initialManagementBaseline,
      shouldPersistDismiss: true,
    };
  }

  if (!obs.managementReady) {
    return prev;
  }

  if (!obs.directorySynced) {
    if (
      prev.phase === "observing" &&
      prev.initialManagementBaseline === "unknown"
    ) {
      const totalInstalled = countInstalledAgentsOnComputers(
        obs.computers,
        obs.agentsByComputer,
      );
      return {
        ...prev,
        initialManagementBaseline: totalInstalled === 0 ? "zero" : "nonzero",
        shouldPersistDismiss: false,
      };
    }
    return prev;
  }

  const cloudInstalledCount = countInstalledAgentsOnComputers(
    obs.computers,
    obs.agentsByComputer,
  );

  if (prev.phase === "triggered") {
    if (cloudInstalledCount < 1) {
      return {
        phase: "suppressed",
        initialManagementBaseline: prev.initialManagementBaseline,
        shouldPersistDismiss: false,
      };
    }
    return prev;
  }

  if (prev.phase === "observing") {
    if (prev.initialManagementBaseline === "nonzero") {
      return {
        phase: "suppressed",
        initialManagementBaseline: "nonzero",
        shouldPersistDismiss: false,
      };
    }
    if (cloudInstalledCount === 0) {
      return {
        phase: "armed",
        initialManagementBaseline: "zero",
        shouldPersistDismiss: false,
      };
    }
    if (prev.initialManagementBaseline === "zero") {
      return {
        phase: "triggered",
        initialManagementBaseline: "zero",
        shouldPersistDismiss: false,
      };
    }
    return {
      phase: "suppressed",
      initialManagementBaseline: "nonzero",
      shouldPersistDismiss: false,
    };
  }

  // prev.phase === "armed"
  if (cloudInstalledCount >= 1) {
    return {
      phase: "triggered",
      initialManagementBaseline: "zero",
      shouldPersistDismiss: false,
    };
  }

  return prev;
}
