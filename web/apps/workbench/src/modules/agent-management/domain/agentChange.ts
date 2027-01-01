import { t } from "../../../i18n";

/** The user-facing Agent change; an upgrade is an install over an older adapter. */
export type AgentChange = "install" | "upgrade" | "uninstall" | "login" | "logout";

/**
 * The computer refused an Agent change because the Agent has tasks in progress
 * or another change; nothing was changed. The user retries later or repeats
 * it with interrupt.
 */
export interface AgentBusyPrompt {
  change: AgentChange;
}

const interruptLabelKeys: Readonly<Record<AgentChange, string>> = {
  install: "computers.management.busy.interruptInstall",
  upgrade: "computers.management.busy.interruptUpgrade",
  uninstall: "computers.management.busy.interruptUninstall",
  login: "computers.management.busy.interruptContinue",
  logout: "computers.management.busy.interruptContinue",
};

export function agentBusyView(prompt: AgentBusyPrompt): {
  message: string;
  interruptLabel: string;
} {
  return {
    message: t("computers.management.busy.message"),
    interruptLabel: t(interruptLabelKeys[prompt.change]),
  };
}
