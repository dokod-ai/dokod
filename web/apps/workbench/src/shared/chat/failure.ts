import { t, type DokodTranslateFn } from "../../i18n";
import { failureMessageKeys } from "./failureKeys";

type AccountPlan = { readonly paid?: boolean; readonly top?: boolean; readonly noLocal?: boolean };

/**
 * Copy for a failed run, chosen by its failure class. `plan` is the account's: on a `paid` one used-up Cloud
 * Computer time means its credits ran short of overage, so the copy names credits; the `top` one has no upgrade to name.
 * `noLocal` leaves out the local computer where the conversation cannot move to one.
 */
export function runFailureMessage(
  failureClass: string,
  translate: DokodTranslateFn = t,
  plan: AccountPlan = {},
): string {
  if (plan.top && failureClass === "FAILURE_CLASS_PLAN_LIMIT") return translate("common.chat.failures.planLimitTop");
  if (plan.top && failureClass === "FAILURE_CLASS_COMPUTER_QUOTA") return translate("common.chat.failures.computerQuotaTop");
  if (plan.paid && failureClass === "FAILURE_CLASS_COMPUTER_QUOTA") return translate("common.chat.failures.computerQuotaPaid");
  if (plan.noLocal && failureClass === "FAILURE_CLASS_COMPUTER_QUOTA") return translate("common.chat.failures.computerQuotaUpgrade");
  const key = Object.hasOwn(failureMessageKeys, failureClass)
    ? failureMessageKeys[failureClass as keyof typeof failureMessageKeys]
    : failureMessageKeys.FAILURE_CLASS_UNKNOWN;
  return translate(key);
}

/** Failures of the computer the run's Agent is on, with copy that names it. */
const agentComputerFailureKeys: Readonly<Record<string, string>> = {
  FAILURE_CLASS_COMPUTER_STORAGE_FULL: "common.chat.failures.agentComputerStorageFull",
  FAILURE_CLASS_COMPUTER_MEMORY: "common.chat.failures.agentComputerMemory",
};

/** Failures of the other computer the run works on, with copy that names it. */
const workspaceComputerFailureKeys: Readonly<Record<string, string>> = {
  FAILURE_CLASS_WORKSPACE_STORAGE_FULL: "common.chat.failures.workspaceComputerStorageFull",
  FAILURE_CLASS_WORKSPACE_UNAVAILABLE: "common.chat.failures.workspaceComputerUnreachable",
};

/**
 * Copy for a failed run in its conversation, where recovery buttons follow the text. IM channels and queued inputs
 * have no such buttons and keep {@link runFailureMessage}. `agentComputerName` names the computer the run's Agent is on.
 * `runComputers` names the computers recorded on the run itself, `workspace` only when it is not the Agent's own;
 * without a name the copy names none.
 */
export function runFailureNotice(
  failureClass: string,
  translate: DokodTranslateFn = t,
  plan: AccountPlan = {},
  agentComputerName?: string,
  runComputers: { readonly agent?: string; readonly workspace?: string } = {},
): string {
  if (failureClass === "FAILURE_CLASS_USAGE_LIMIT") return translate("common.chat.failures.usageLimitSwitch");
  if (failureClass === "FAILURE_CLASS_COMPUTER_UNAVAILABLE") {
    return agentComputerName
      ? translate("common.chat.failures.agentComputerUnreachable", { computer: agentComputerName })
      : translate("common.chat.failures.agentComputerUnavailable");
  }
  if (runComputers.agent && Object.hasOwn(agentComputerFailureKeys, failureClass)) {
    return translate(agentComputerFailureKeys[failureClass]!, { computer: runComputers.agent });
  }
  if (runComputers.workspace && Object.hasOwn(workspaceComputerFailureKeys, failureClass)) {
    return translate(workspaceComputerFailureKeys[failureClass]!, { computer: runComputers.workspace });
  }
  return runFailureMessage(failureClass, translate, plan);
}

/**
 * Copy for a failed subagent, chosen by its failure class. Without a known reason it only says that it failed: the
 * copy for an unknown failure asks the user to resend, and only the Agent can run its subagent again.
 */
export function subagentFailureMessage(failureClass = "", translate: DokodTranslateFn = t): string {
  return Object.hasOwn(failureMessageKeys, failureClass) && failureClass !== "FAILURE_CLASS_UNKNOWN"
    ? runFailureMessage(failureClass, translate)
    : translate("common.chat.tool.status.failed");
}

/** Copy for a queued input whose start was blocked, chosen by its failure class; `plan` as for {@link runFailureMessage}. */
export function blockedInputFailureMessage(
  failure: { readonly errorClass?: string },
  translate: DokodTranslateFn = t,
  plan: AccountPlan = {},
): string {
  if (!failure.errorClass || failure.errorClass === "FAILURE_CLASS_UNSPECIFIED" || failure.errorClass === "FAILURE_CLASS_UNKNOWN") {
    return translate("agent.errors.blockedInput");
  }
  return runFailureMessage(failure.errorClass, translate, plan);
}
