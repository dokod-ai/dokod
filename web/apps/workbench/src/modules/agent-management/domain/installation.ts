import type { InstallationAction, InstallationState } from "@dokod/sdk";
import { t } from "../../../i18n";
import type { AgentOperation } from "./operation";
export type { InstallationAction, InstallationState } from "@dokod/sdk";
export function isInstalled(state: InstallationState): boolean {
  return state === "installed";
}

/** A pending action is followed at this pace while its row is shown. */
export const actionPollMs = 1500;

/** Pending and not past its deadline, even if the computer stopped answering. */
export function actionPending(
  action: InstallationAction | null | undefined,
  now = Date.now(),
): action is InstallationAction {
  if (action?.state !== "pending") return false;
  const deadline = Date.parse(action.expiresAt);
  return Number.isFinite(deadline) && deadline > now;
}

/** An action past its deadline ends locally as a timeout. */
export function expireAction(action: InstallationAction): InstallationAction {
  return {
    ...action,
    state: "failed",
    phase: "",
    errorCode: "INSTALLATION_TIMEOUT",
  };
}

const actionErrorKeys: Readonly<Record<string, string>> = {
  DOWNLOAD_FAILED: "computers.management.installation.errors.DOWNLOAD_FAILED",
  INSUFFICIENT_SPACE: "computers.management.installation.errors.INSUFFICIENT_SPACE",
  INSTALL_FAILED: "computers.management.installation.errors.INSTALL_FAILED",
  UNINSTALL_FAILED: "computers.management.installation.errors.UNINSTALL_FAILED",
  INITIALIZE_FAILED: "computers.management.installation.errors.INITIALIZE_FAILED",
  MANAGEMENT_UNSUPPORTED: "computers.management.installation.errors.MANAGEMENT_UNSUPPORTED",
  INSTALLATION_TIMEOUT: "computers.management.installation.errors.INSTALLATION_TIMEOUT",
};

/** Page text for a failed action; raw codes are never shown to users. */
export function actionErrorMessage(code: string): string {
  const key = actionErrorKeys[code];
  if (key) return t(key);
  return code ? t("computers.management.installation.errors.fallback") : "";
}

export interface AgentManagementView {
  state: InstallationState;
  errorCode?: string;
  adapterDigest?: string;
  version?: string;
  upgradeAvailable?: boolean;
  availableVersion?: string;
}

export type InstallationProgressPhase =
  | "waking"
  | "downloading"
  | "installing"
  | "uninstalling"
  | null;

/**
 * Initial step while the install/upgrade request is in flight and before the
 * computer returns its authoritative action phase: an adapter release not yet
 * downloaded onto the computer starts with downloading rather than installing.
 */
function submittingInstallPhase(
  management: AgentManagementView,
): "downloading" | "installing" {
  if (!management.adapterDigest) return "downloading";
  if (management.upgradeAvailable) return "downloading";
  if (
    management.availableVersion &&
    management.version !== management.availableVersion
  )
    return "downloading";
  if (
    management.state === "failed" &&
    (management.errorCode === "DOWNLOAD_FAILED" ||
      management.errorCode === "INITIALIZE_FAILED" ||
      management.errorCode === "INSUFFICIENT_SPACE")
  )
    return "downloading";
  return "installing";
}

/** Active waking/download/install/uninstall step for distinct progress visuals; null when idle. */
export function installationProgressPhase(
  management: AgentManagementView,
  action: InstallationAction | null,
  operation: AgentOperation,
  now = Date.now(),
  computer?: { readonly status: string },
): InstallationProgressPhase {
  if (actionPending(action, now)) {
    if (action.phase === "downloading") return "downloading";
    if (action.phase === "uninstalling" || action.kind === "uninstall")
      return "uninstalling";
    return "installing";
  }
  if (operation.phase === "submitting") {
    if (
      (operation.kind === "install" || operation.kind === "uninstall") &&
      computer &&
      !computerOnline(computer)
    ) {
      return "waking";
    }
    if (operation.kind === "install") return submittingInstallPhase(management);
    if (operation.kind === "uninstall") return "uninstalling";
  }
  return null;
}

/**
 * A pending action shows its step. The page's installation request shows
 * progress while the Server wakes the computer and returns that action. Once
 * neither is pending, only fixed or unapplied state is shown.
 */
export function installationStatusLabel(
  management: AgentManagementView,
  action: InstallationAction | null,
  operation: AgentOperation,
  now = Date.now(),
  computer?: { readonly status: string },
): string {
  if (actionPending(action, now)) {
    switch (action.phase) {
      case "downloading":
        return t("computers.management.installation.status.downloading");
      case "uninstalling":
        return t("computers.management.installation.status.uninstalling");
      default:
        return action.kind === "uninstall"
          ? t("computers.management.installation.status.uninstalling")
          : t("computers.management.installation.status.installing");
    }
  }
  if (operation.phase === "submitting") {
    if (
      (operation.kind === "install" || operation.kind === "uninstall") &&
      computer &&
      !computerOnline(computer)
    ) {
      return t("computers.computer.presence.starting");
    }
    if (operation.kind === "install")
      return submittingInstallPhase(management) === "downloading"
        ? t("computers.management.installation.status.downloading")
        : t("computers.management.installation.status.installing");
    if (operation.kind === "uninstall")
      return t("computers.management.installation.status.uninstalling");
  }
  switch (management.state) {
    case "not_installed":
      return t("computers.management.installation.status.notInstalled");
    case "installed":
      return t("computers.management.installation.status.installed");
    case "failed":
      return t("computers.management.installation.status.failed");
  }
}

/**
 * Installing or removing an Agent needs the computer running. The Server wakes
 * it. An offline computer asks first; one that is already starting continues.
 */
export function computerInstallationAction(computer: {
  status: string;
  kind?: string;
}): "run" | "confirm-wake" {
  return computer.kind === "local" || computerOnline(computer) || computerStarting(computer) ? "run" : "confirm-wake";
}

/** Only a running computer has actions; reading them never starts one. */
export function computerRunning(computer: { status: string }): boolean {
  return computerOnline(computer) || computer.status === "starting";
}

/** A ready computer is online: a running Cloud Computer, or a connected Mac. */
export function computerOnline(computer: { readonly status: string }): boolean {
  return computer.status === "ready";
}

/** A Cloud Computer whose sandbox is still being created, started or woken. */
export function computerStarting(computer: { readonly status: string }): boolean {
  return (
    computer.status === "pending" ||
    computer.status === "creating" ||
    computer.status === "starting" ||
    computer.status === "waking"
  );
}
