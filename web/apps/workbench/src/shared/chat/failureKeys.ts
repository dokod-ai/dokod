import type { FailureClass } from "@dokod/sdk";

export const failureMessageKeys: Record<
  Exclude<FailureClass, "FAILURE_CLASS_UNSPECIFIED">,
  string
> = {
  FAILURE_CLASS_USAGE_LIMIT: "common.chat.failures.usageLimit",
  FAILURE_CLASS_MODEL_CAPACITY: "common.chat.failures.modelCapacity",
  FAILURE_CLASS_MODEL_PROVIDER_ERROR: "common.chat.failures.modelProviderError",
  FAILURE_CLASS_NETWORK: "common.chat.failures.network",
  FAILURE_CLASS_AUTHENTICATION: "common.chat.failures.authentication",
  FAILURE_CLASS_PERMISSION: "common.chat.failures.permission",
  FAILURE_CLASS_INVALID_REQUEST: "common.chat.failures.invalidRequest",
  FAILURE_CLASS_NATIVE_SESSION_LOST: "common.chat.failures.nativeSessionLost",
  FAILURE_CLASS_AGENT_EXITED: "common.chat.failures.agentExited",
  FAILURE_CLASS_AGENT_UNRESPONSIVE: "common.chat.failures.agentUnresponsive",
  FAILURE_CLASS_AGENT_UPDATING: "common.chat.failures.agentUpdating",
  FAILURE_CLASS_AGENT_SETUP_REQUIRED: "common.chat.failures.agentSetupRequired",
  FAILURE_CLASS_AGENT_UNSUPPORTED: "common.chat.failures.agentUnsupported",
  FAILURE_CLASS_MODEL_SOURCE: "common.chat.failures.modelSource",
  FAILURE_CLASS_COMPUTER_UNAVAILABLE: "common.chat.failures.computerUnavailable",
  FAILURE_CLASS_COMPUTER_STORAGE_FULL: "common.chat.failures.computerStorageFull",
  FAILURE_CLASS_WORKSPACE_STORAGE_FULL: "common.chat.failures.workspaceStorageFull",
  FAILURE_CLASS_COMPUTER_MEMORY: "common.chat.failures.computerMemory",
  FAILURE_CLASS_WORKSPACE_UNAVAILABLE:
    "common.chat.failures.workspaceUnavailable",
  FAILURE_CLASS_LOCAL_COMPUTER_OFFLINE: "common.chat.failures.localComputerOffline",
  FAILURE_CLASS_MODEL_UNAVAILABLE: "common.chat.failures.modelUnavailable",
  FAILURE_CLASS_REGION_UNSUPPORTED: "common.chat.failures.regionUnsupported",
  FAILURE_CLASS_AGENT_START_FAILED: "common.chat.failures.agentStartFailed",
  FAILURE_CLASS_AGENT_START_TIMEOUT: "common.chat.failures.agentStartTimeout",
  FAILURE_CLASS_BALANCE_INSUFFICIENT: "common.chat.failures.balanceInsufficient",
  FAILURE_CLASS_CONTENT_REFUSED: "common.chat.failures.contentRefused",
  FAILURE_CLASS_PREPARATION_FAILED: "common.chat.failures.preparationFailed",
  FAILURE_CLASS_INTERRUPTED: "common.chat.failures.interrupted",
  FAILURE_CLASS_TURN_LIMIT: "common.chat.failures.turnLimit",
  FAILURE_CLASS_TURN_NOT_ACTIVE: "common.chat.failures.turnNotActive",
  FAILURE_CLASS_COMPUTER_DELETED: "common.chat.failures.computerDeleted",
  FAILURE_CLASS_COMPUTER_QUOTA: "common.chat.failures.computerQuota",
  FAILURE_CLASS_PLAN_LIMIT: "common.chat.failures.planLimit",
  FAILURE_CLASS_UNKNOWN: "common.chat.failures.unknown",
};

/** Where an IM owner settles used-up Cloud Computer time or a plan limit; IM channels have no plan view to open. */
export const failurePlanUrl = "https://dokod.ai/profile/plan";

/**
 * Failures whose IM message ends with the plan link (`common.chat.failures.planLink`). The Web failure card offers
 * buttons instead, so its copy carries no URL.
 */
export const failuresWithPlanLink: readonly FailureClass[] = [
  "FAILURE_CLASS_COMPUTER_QUOTA",
  "FAILURE_CLASS_PLAN_LIMIT",
];

/**
 * Failures whose IM message also names topping up credits (`common.chat.failures.computerQuotaTopUp`): an IM message
 * does not know the account's plan, while the Web card picks its copy and buttons by plan.
 */
export const failuresWithTopUp: readonly FailureClass[] = ["FAILURE_CLASS_COMPUTER_QUOTA"];

export type RunFailureTone = "danger" | "warning" | "neutral";

const runFailureTones: Partial<Record<FailureClass, RunFailureTone>> = {
  FAILURE_CLASS_USAGE_LIMIT: "warning",
  FAILURE_CLASS_BALANCE_INSUFFICIENT: "warning",
  FAILURE_CLASS_COMPUTER_QUOTA: "warning",
  FAILURE_CLASS_PLAN_LIMIT: "warning",
  FAILURE_CLASS_AGENT_UPDATING: "neutral",
};

/**
 * How alarming a failed run looks: used-up quota or balance warns, an update is quiet, anything else is a fault. That includes
 * `INTERRUPTED`, a lost runtime or result: a run the user stopped ends without a failure class.
 */
export function runFailureTone(failureClass: FailureClass | undefined): RunFailureTone {
  return (failureClass && runFailureTones[failureClass]) || "danger";
}
