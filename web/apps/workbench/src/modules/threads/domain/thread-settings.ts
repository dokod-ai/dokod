import type { DokodErrorReason, Thread } from "@dokod/sdk";
import { t } from "../../../i18n";

export interface ThreadSettingsValues {
  readonly modelSourceId: string;
  readonly model: string;
  readonly reasoningEffort?: string;
}

export interface SettingsThread extends ThreadSettingsValues {
  readonly id: string;
  readonly readOnly: boolean;
  readonly agentComputerId: string;
  readonly workspaceComputerId: string;
  readonly agentKey: string;
  readonly reasoningEffort: string;
}

export function settingsThreadOf(value: Thread): SettingsThread {
  return {
    id: value.id,
    readOnly: !!value.readOnlyReason,
    agentComputerId: value.agentComputerId,
    workspaceComputerId: value.workspaceComputerId,
    agentKey: value.agentKey,
    modelSourceId: value.modelSourceId ?? "",
    model: value.model ?? "",
    reasoningEffort: value.reasoningEffort ?? "",
  };
}

export interface MoveExecutionRequest {
  readonly agentComputerId: string;
  readonly workspaceComputerId: string;
  readonly agentKey: string;
  readonly stopRunning?: boolean;
}

export type MoveExecutionResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly busy?: boolean; readonly failure: ThreadSettingsFailure };

export interface SettingsChoice {
  readonly value: string;
  readonly label: string;
}

export interface SettingsReasoningChoice extends SettingsChoice {
  readonly description?: string;
}

export interface SettingsModelChoice extends SettingsChoice {
  /** Versioned model an alias ID currently stands for. */
  readonly resolvedModel?: string;
  /** Needs the account's extra usage: "off" is locked, "on" is billed on top of the plan. */
  readonly extraUsage?: "off" | "on";
  readonly reasoningKnown?: boolean;
  readonly reasoningEfforts?: readonly SettingsReasoningChoice[];
  readonly defaultReasoningEffort?: string;
}

export interface SettingsSourceChoice extends SettingsChoice {
  /** Absent when only a retained Thread source ID is known. */
  readonly kind?: string;
}

export interface SettingsModelGroup extends SettingsSourceChoice {
  /** Null until this source has returned a catalog. An observed catalog can be empty. */
  readonly models: readonly SettingsModelChoice[] | null;
  readonly loading: boolean;
  readonly error: ThreadSettingsFailure | null;
}

export interface SettingsSource extends SettingsSourceChoice {
  /** Empty means the source is not restricted to one harness. */
  readonly agentKey: string;
}

export type ThreadSettingsOperation = "read" | "write";

export type ThreadSettingsFailure = {
  readonly uncertain: boolean;
  readonly operation?: ThreadSettingsOperation;
  readonly sourceKind?: string;
} & (
  | { readonly reason: DokodErrorReason; readonly message?: never }
  | { readonly message: string; readonly reason?: never }
);

export function settingsFailureMessage(failure: ThreadSettingsFailure): string {
  if (failure.message !== undefined) return failure.message;
  const isRead = failure.operation === "read";
  if (failure.reason === "ROUTER_ARCHIVED")
    return t("common.threadSettings.errorRouterArchived");
  if (failure.reason === "ROUTER_BUSY")
    return t("common.threadSettings.errorRouterBusy");
  if (failure.reason === "MODEL_CATALOG_UNOBSERVED")
    return t("common.threadSettings.errorModelCatalogNotReady");
  if (failure.reason === "MODEL_SOURCE_CATALOG_UNSUPPORTED")
    return t("common.threadSettings.errorModelCatalogUnsupported");
  if (failure.reason === "MODEL_SOURCE_CREDENTIALS_REJECTED")
    return t("common.threadSettings.errorCredentialsRejected");
  if (failure.reason === "EXECUTION_PROFILE_SOURCE_UNSUPPORTED")
    return t("common.threadSettings.errorSourceUnsupported");
  if (failure.reason === "EXECUTION_PROFILE_MODEL_NOT_INCLUDED")
    return t("common.threadSettings.errorModelNotIncluded");
  if (failure.reason === "COMPUTER_UNAVAILABLE")
    return t("common.requestErrors.computerUnavailable");
  if (failure.reason === "AGENT_NOT_INSTALLED")
    return t("common.requestErrors.agentNotInstalled");
  if (failure.reason === "AGENT_BUSY")
    return t("common.requestErrors.agentBusy");
  if (failure.reason === "UNAVAILABLE")
    return t(
      failure.sourceKind === "api"
        ? "common.threadSettings.errorModelCatalogUnavailable"
        : "common.requestErrors.unavailable",
    );
  if (failure.reason === "RESOURCE_EXHAUSTED")
    return t("common.requestErrors.resourceExhausted");
  if (failure.reason === "INTERNAL" || failure.reason === "UNKNOWN")
    return t("common.requestErrors.internal");
  if (failure.reason === "UNAUTHENTICATED")
    return t(isRead ? "common.requestErrors.unauthenticated" : "common.threadSettings.errorUnauthenticated");
  if (failure.reason === "PERMISSION_DENIED")
    return t(isRead ? "common.requestErrors.permissionDenied" : "common.threadSettings.errorPermissionDenied");
  if (failure.reason === "NOT_FOUND") return t("common.threadSettings.errorNotFound");
  if (failure.reason === "ABORTED")
    return t(isRead ? "common.requestErrors.aborted" : "common.threadSettings.errorBusyOrChanged");
  if (failure.reason === "FAILED_PRECONDITION")
    return t(isRead ? "common.requestErrors.failedPrecondition" : "common.threadSettings.errorBusyOrChanged");
  if (failure.reason === "INVALID_ARGUMENT")
    return t(isRead ? "common.requestErrors.invalidArgument" : "common.threadSettings.errorInvalidArgument");
  return t("common.threadSettings.errorRequestFailed");
}
