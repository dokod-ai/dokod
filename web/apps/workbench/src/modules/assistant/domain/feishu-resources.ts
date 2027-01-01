import type { FeishuResourceAuthorization } from "@dokod/sdk";
import type { RegistrationBrand } from "./registration";

export const FEISHU_MAX_ADDITIONAL_SCOPES = 128;
export const FEISHU_MAX_SCOPE_LENGTH = 256;

export type FeishuAdditionalScopesErrorKind = "too_many" | "too_long" | "invalid_format";

const FEISHU_ADDITIONAL_SCOPE_RE = /^[a-z][a-z0-9_]*(?::[a-zA-Z0-9_.]+){1,3}$/;

/** Matches backend validateAdditionalResourceScopes constraints. */
export function validateFeishuAdditionalScopes(
  scopes: readonly string[],
): FeishuAdditionalScopesErrorKind | null {
  if (scopes.length > FEISHU_MAX_ADDITIONAL_SCOPES) return "too_many";
  for (const scope of scopes) {
    if (scope.length > FEISHU_MAX_SCOPE_LENGTH) return "too_long";
    if (scope !== "offline_access" && !FEISHU_ADDITIONAL_SCOPE_RE.test(scope)) {
      return "invalid_format";
    }
  }
  return null;
}

export interface FeishuResourcesState {
  readonly open: boolean;
  readonly brand: RegistrationBrand;
  readonly connectionId: string;
  readonly authorization: FeishuResourceAuthorization | null;
  readonly watchingFlow: boolean;
  readonly busy: boolean;
  readonly error: string;
  readonly additionalScopesText: string;
}
