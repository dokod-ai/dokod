import {
  PLAN_LIMIT_KINDS,
  PLAN_UPGRADE_REASONS,
  UNCONFIRMED_ERROR_REASONS,
  type DokodErrorReason,
  type PlanLimit,
  type PlanLimitKind,
  type PlanUpgradeReason,
} from "./errors.generated.js";

export {
  DOKOD_ERROR_REASONS,
  PLAN_LIMIT_KINDS,
  PLAN_UPGRADE_REASONS,
  UNCONFIRMED_ERROR_REASONS,
  isDokodErrorReason,
  type DokodErrorReason,
  type PlanLimit,
  type PlanLimitKind,
  type PlanUpgradeReason,
  type UnconfirmedErrorReason,
} from "./errors.generated.js";

/** Failures from a dokod request share its observed HTTP status and write certainty. */
export abstract class DokodRequestError extends Error {
  protected constructor(message: string, readonly status: number, readonly uncertain = false) {
    super(message);
  }
}

/** The page where the account owner compares plans and upgrades. */
export const planUpgradeUrl = "https://dokod.ai/profile/plan";

const planUpgradeReasonSet: ReadonlySet<string> = new Set(PLAN_UPGRADE_REASONS);
const unconfirmedErrorReasonSet: ReadonlySet<string> = new Set(UNCONFIRMED_ERROR_REASONS);
const planLimitKindSet: ReadonlySet<string> = new Set(PLAN_LIMIT_KINDS);

/** Only a failure received from the server has an envelope reason; `data` is the envelope's data, null unless the reason defines one. */
export class DokodServerError extends DokodRequestError {
  /** `planUpgradeUrl` when the account's plan refused the request (`PLAN_UPGRADE_REASONS`); null otherwise. */
  readonly upgradeUrl: string | null;

  constructor(
    message: string,
    status: number,
    readonly reason: DokodErrorReason,
    uncertain = false,
    readonly data: unknown = null,
  ) {
    super(message, status, uncertain);
    this.upgradeUrl = planUpgradeReasonSet.has(reason) ? planUpgradeUrl : null;
  }
}

/** The plan limit a `PLAN_LIMIT_REACHED` error names; null for any other error or a limit this client does not know. */
export function planLimitOf(error: unknown): PlanLimit | null {
  if (!(error instanceof DokodServerError) || error.reason !== "PLAN_LIMIT_REACHED") return null;
  const data = error.data as Partial<Record<keyof PlanLimit, unknown>> | null;
  if (!data || typeof data !== "object" || typeof data.kind !== "string" || !planLimitKindSet.has(data.kind)) return null;
  const number = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : 0);
  return {
    kind: data.kind as PlanLimitKind,
    plan: typeof data.plan === "string" ? data.plan : "",
    limit: number(data.limit),
    requiredPlan: typeof data.requiredPlan === "string" ? data.requiredPlan : "",
    requiredLimit: number(data.requiredLimit),
  };
}

/** Why the account's plan refused a request, where to upgrade, and for `PLAN_LIMIT_REACHED` which limit refused it. */
export interface PlanRefusal {
  readonly reason: PlanUpgradeReason;
  readonly upgradeUrl: string;
  /** Null for any other reason or a limit this client does not know. */
  readonly planLimit: PlanLimit | null;
}

/** The plan refusal an error carries; null for any other error. */
export function planRefusalOf(error: unknown): PlanRefusal | null {
  if (!(error instanceof DokodServerError) || !error.upgradeUrl) return null;
  return {
    reason: error.reason as PlanUpgradeReason,
    upgradeUrl: error.upgradeUrl,
    planLimit: planLimitOf(error),
  };
}

export type DokodClientErrorKind =
  | "REQUEST_TIMEOUT"
  | "NETWORK_UNCONFIRMED"
  | "INVALID_RESPONSE"
  | "INVALID_INPUT"
  | "RESOURCE_NOT_FOUND"
  | "DOWNLOAD_TRANSFER_FAILED"
  | "UPLOAD_TRANSFER_FAILED"
  | "UPLOAD_COMPLETION_TIMEOUT";

/** The SDK detected this failure locally, without a server business error. */
export class DokodClientError extends DokodRequestError {
  constructor(message: string, status: number, readonly kind: DokodClientErrorKind, uncertain = false) {
    super(message, status, uncertain);
  }
}

/**
 * Server codes whose write outcome is unconfirmed: read the current state once
 * before retrying. Driven by the server error contract.
 */
export function unconfirmedCode(code: string): boolean {
  return unconfirmedErrorReasonSet.has(code);
}
