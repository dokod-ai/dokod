import {
  DokodClientError,
  DokodServerError,
  UploadVerificationError,
  planLimitOf,
  planRefusalOf as sdkPlanRefusalOf,
  type DokodErrorReason,
  type PlanLimit,
} from "@dokod/sdk";
import { t } from "../i18n";
import { keyParam } from "../i18n/keyParam";
import { accountPlanStore, type PlanRefusal } from "./planUpgrade";

const runtimeErrorTypes = [
  TypeError,
  ReferenceError,
  SyntaxError,
  RangeError,
  EvalError,
  URIError,
];

const technicalErrorPattern =
  /\b(?:is not a function|is not a constructor|is not defined|is not iterable|Cannot read propert|Cannot set propert|Cannot destructure|undefined is not an object|null is not an object|Maximum call stack size exceeded|Unexpected token|Unexpected end of JSON|Failed to fetch|Load failed|NetworkError|ERR_[A-Z0-9_]+)\b/i;

const localizedErrors = new WeakSet<Error>();

const serverReasonKeys: Readonly<Partial<Record<DokodErrorReason, string>>> = {
  UNAUTHENTICATED: "common.requestErrors.unauthenticated",
  PERMISSION_DENIED: "common.requestErrors.permissionDenied",
  NOT_FOUND: "common.requestErrors.notFound",
  INVALID_ARGUMENT: "common.requestErrors.invalidArgument",
  ALREADY_EXISTS: "common.requestErrors.alreadyExists",
  ABORTED: "common.requestErrors.aborted",
  FAILED_PRECONDITION: "common.requestErrors.failedPrecondition",
  UNAVAILABLE: "common.requestErrors.unavailable",
  RESOURCE_EXHAUSTED: "common.requestErrors.resourceExhausted",
  UNIMPLEMENTED: "common.requestErrors.unimplemented",
  INTERNAL: "common.requestErrors.internal",
  UNKNOWN: "common.requestErrors.internal",
  COMPUTER_UNAVAILABLE: "common.requestErrors.computerUnavailable",
  AGENT_BUSY: "common.requestErrors.agentBusy",
  AGENT_NOT_INSTALLED: "common.requestErrors.agentNotInstalled",
  AGENT_UNAVAILABLE: "common.requestErrors.agentUnavailable",
  AGENT_ACCOUNT_LOGIN_PENDING: "common.requestErrors.agentLoginPending",
  COMPUTER_DELETED: "common.requestErrors.computerDeleted",
  COMPUTER_QUOTA_EXHAUSTED: "common.requestErrors.computerQuotaExhausted",
  PLAN_LIMIT_REACHED: "common.requestErrors.planLimitReached",
  CLOUD_COMPUTER_MEMBERS_ONLY: "common.requestErrors.cloudComputerMembersOnly",
  LOCAL_COMPUTER_OFFLINE: "common.requestErrors.localComputerOffline",
  WORKSPACE_RUNTIME_MISSING: "common.requestErrors.workspaceRuntimeMissing",
  WORKSPACE_NOT_RUNNING: "common.requestErrors.workspaceNotRunning",
  WORKSPACE_DELETE_UNCONFIRMED: "common.requestErrors.workspaceDeleteUnconfirmed",
  REPLY_TARGET_CHANGED: "common.requestErrors.replyTargetChanged",
  REPLY_TARGET_UNSUPPORTED: "common.requestErrors.replyTargetUnsupported",
  MODEL_CATALOG_UNOBSERVED: "common.threadSettings.errorModelCatalogNotReady",
  MODEL_SOURCE_CATALOG_UNSUPPORTED: "common.threadSettings.errorModelCatalogUnsupported",
  MODEL_SOURCE_CREDENTIALS_REJECTED: "common.threadSettings.errorCredentialsRejected",
  MODEL_SOURCE_NAME_INVALID: "common.chat.modelSource.errors.nameInvalid",
  MODEL_SOURCE_BASE_URL_INVALID: "common.chat.modelSource.errors.baseUrlInvalid",
  MODEL_SOURCE_API_KEY_INVALID: "common.chat.modelSource.errors.apiKeyInvalid",
  EXECUTION_PROFILE_SOURCE_UNSUPPORTED: "common.threadSettings.errorSourceUnsupported",
  EXECUTION_PROFILE_MODEL_NOT_INCLUDED: "common.threadSettings.errorModelNotIncluded",
  ROUTER_ARCHIVED: "common.threadSettings.errorRouterArchived",
  ROUTER_BUSY: "common.threadSettings.errorRouterBusy",
  MCP_URL_NOT_ALLOWED: "computers.customMcp.errors.MCP_URL_NOT_ALLOWED",
  MCP_OAUTH_CLIENT_REQUIRED: "computers.customMcp.errors.MCP_OAUTH_CLIENT_REQUIRED",
  MCP_OAUTH_REGISTRATION_REJECTED: "computers.customMcp.errors.MCP_OAUTH_REGISTRATION_REJECTED",
  MCP_OAUTH_DENIED: "computers.customMcp.errors.MCP_OAUTH_DENIED",
  MCP_OAUTH_DISCOVERY_FAILED: "computers.customMcp.errors.oauthIncomplete",
  MCP_OAUTH_EXCHANGE_FAILED: "computers.customMcp.errors.oauthIncomplete",
  MCP_UNREACHABLE: "computers.customMcp.errors.MCP_UNREACHABLE",
  MCP_PROTOCOL_ERROR: "computers.customMcp.errors.MCP_PROTOCOL_ERROR",
  MCP_AUTH_REQUIRED: "computers.customMcp.errors.MCP_AUTH_REQUIRED",
  MCP_INSUFFICIENT_SCOPE: "computers.customMcp.errors.MCP_INSUFFICIENT_SCOPE",
  UPLOAD_TOO_MANY_PENDING: "common.requestErrors.uploadTooManyPending",
  UPLOAD_STORAGE_UNAVAILABLE: "common.requestErrors.uploadStorageUnavailable",
  UPLOAD_STORAGE_UNCONFIGURED: "common.requestErrors.uploadStorageUnavailable",
  UPLOAD_EXPIRED: "common.requestErrors.uploadExpired",
  UPLOAD_STORAGE_CONFLICT: "common.requestErrors.uploadExpired",
  UPLOAD_SIZE_EXCEEDED: "common.requestErrors.uploadSizeExceeded",
  UPLOAD_EMPTY_NOT_ALLOWED: "common.requestErrors.invalidArgument",
  UPLOAD_CONTENT_TYPE_NOT_ALLOWED: "common.requestErrors.invalidArgument",
  UPLOAD_IMAGE_SIGNATURE_MISMATCH: "common.requestErrors.uploadImageSignatureMismatch",
  UPLOAD_OBJECT_MISSING: "common.requestErrors.uploadTransferFailed",
  UPLOAD_PARTS_INCOMPLETE: "common.requestErrors.uploadTransferFailed",
  UPLOAD_CHECKSUM_MISMATCH: "common.requestErrors.uploadVerificationFailed",
  UPLOAD_SIZE_MISMATCH: "common.requestErrors.uploadVerificationFailed",
  UPLOAD_CONTENT_TYPE_MISMATCH: "common.requestErrors.uploadVerificationFailed",
};

/** What refused the request when a higher plan resolves it: used-up Cloud Computer time or a plan limit; "" otherwise. */
export function planUpgradeRefusalOf(error: unknown): PlanRefusal {
  const refusal = sdkPlanRefusalOf(error);
  if (!refusal || (refusal.planLimit && refusal.planLimit.requiredPlan === "")) return "";
  return refusal.reason === "COMPUTER_QUOTA_EXHAUSTED" ? "time" : "limit";
}

const planTiers = new Set(["free", "lite", "plus", "ultra"]);
const planNameParam = (group: "planTier" | "planSubject", plan: string) =>
  planTiers.has(plan) ? keyParam(`common.requestErrors.${group}.${plan}`) : plan;
/** A plan's name as the user knows it. */
export const planTierName = (plan: string) =>
  planTiers.has(plan) ? t(`common.requestErrors.planTier.${plan as "free"}`) : plan;

/** The plan limit a refusal names, in the user's words: the tier's limit and, when one exists, the tier that lifts it. */
export function planLimitMessage(limit: PlanLimit): string {
  const kind = ({ running: "Running", retained: "Retained", disk: "Disk", disk_total: "DiskTotal", spec: "Spec" } as const)[limit.kind];
  // A size limit is a size weight; the user knows it as the machine minutes one hour of the size uses.
  const scale = limit.kind === "spec" ? 60 : 1;
  const values = {
    // Keys, so the name follows the language of the sentence.
    plan: planNameParam("planSubject", limit.plan),
    limit: limit.limit * scale,
    required: planNameParam("planTier", limit.requiredPlan),
    requiredLimit: limit.requiredLimit * scale,
  };
  return limit.requiredPlan
    ? t(`common.requestErrors.planLimit${kind}`, values)
    : t(`common.requestErrors.planLimit${kind}Top`, values);
}

/** Used-up Cloud Computer time. A paid plan runs past its minutes on credits, so it is refused only when they fall short. */
export const computerTimeUsedUpMessage = () =>
  t(accountPlanStore.top ? "common.chat.failures.computerQuotaTop" : accountPlanStore.paid ? "common.chat.failures.computerQuotaPaid" : "common.requestErrors.computerQuotaExhausted");

/** Too little Cloud Computer time left for a new one: a free plan may still have a little, so it is not called used up. */
export const computerTimeShortMessage = () =>
  accountPlanStore.paid || accountPlanStore.top ? computerTimeUsedUpMessage() : t("common.requestErrors.computerTimeShort");

/** Marks an error with localized user-facing copy so errorMessage() preserves it over generic code mapping. */
export function localizeError<T extends Error>(error: T, message: string): T {
  error.message = message;
  localizedErrors.add(error);
  return error;
}

/** Returns true when an error comes from a JS engine failure or raw browser error with no user meaning. */
export function isInternalRuntimeError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  if (typeof DOMException !== "undefined" && error instanceof DOMException) return true;
  if (runtimeErrorTypes.some((Ctor) => error instanceof Ctor)) return true;
  return technicalErrorPattern.test(error.message);
}

const uploadTransferKinds: ReadonlySet<string> = new Set([
  "NETWORK_UNCONFIRMED", "REQUEST_TIMEOUT", "UPLOAD_TRANSFER_FAILED", "UPLOAD_COMPLETION_TIMEOUT",
]);
const uploadTransferReasons: ReadonlySet<DokodErrorReason> = new Set([
  "UPLOAD_EXPIRED", "UPLOAD_STORAGE_CONFLICT", "UPLOAD_OBJECT_MISSING", "UPLOAD_PARTS_INCOMPLETE",
  "UPLOAD_CHECKSUM_MISMATCH", "UPLOAD_SIZE_MISMATCH", "UPLOAD_STORAGE_UNAVAILABLE",
  "UNAVAILABLE", "INTERNAL", "UNKNOWN",
]);

/** True when an upload broke on the way and the same file may go through again, unlike a refused size or type. */
export function isUploadTransferFailure(error: unknown): boolean {
  if (error instanceof DokodClientError) return uploadTransferKinds.has(error.kind) ||
    (error.kind === "INVALID_RESPONSE" && error.status >= 500);
  if (error instanceof UploadVerificationError) return uploadTransferReasons.has(error.failureCode as DokodErrorReason);
  return error instanceof DokodServerError && uploadTransferReasons.has(error.reason);
}

/** Extracts a user-safe error message, mapping protocol/server error codes and replacing raw runtime text with fallback copy. */
export function errorMessage(error: unknown, fallback = t("common.requestErrors.defaultFallback")): string {
  if (error instanceof Error && localizedErrors.has(error)) {
    const text = error.message.trim();
    return text || fallback;
  }
  if (error instanceof DokodClientError) {
    if (error.kind === "NETWORK_UNCONFIRMED") return t("common.requestErrors.networkUnconfirmed");
    if (error.kind === "REQUEST_TIMEOUT") return t("common.requestErrors.requestTimeout");
    if (error.kind === "INVALID_RESPONSE") return t("common.requestErrors.invalidResponse");
    if (error.kind === "UPLOAD_TRANSFER_FAILED") return t("common.requestErrors.uploadTransferFailed");
    if (error.kind === "UPLOAD_COMPLETION_TIMEOUT") return t("common.requestErrors.requestTimeout");
    return fallback;
  }
  if (error instanceof UploadVerificationError) {
    const key = serverReasonKeys[error.failureCode as DokodErrorReason];
    return key ? t(key) : t("common.requestErrors.uploadVerificationFailed");
  }
  if (error instanceof DokodServerError) {
    const limit = planLimitOf(error);
    if (limit) return planLimitMessage(limit);
    if (error.reason === "COMPUTER_QUOTA_EXHAUSTED") return computerTimeUsedUpMessage();
    const key = serverReasonKeys[error.reason];
    return key ? t(key) : fallback;
  }
  if (!(error instanceof Error) || isInternalRuntimeError(error)) {
    return fallback;
  }
  const text = error.message.trim();
  return text || fallback;
}
