export const MAX_MODEL_SOURCE_NAME_BYTES = 256;
export const MAX_MODEL_SOURCE_BASE_URL_BYTES = 2048;
export const MAX_MODEL_SOURCE_API_KEY_BYTES = 32768;

export type ModelSourceNameError = "required" | "too_long" | "invalid_chars";
export type ModelSourceBaseUrlError = "required" | "invalid" | "too_long";
export type ModelSourceApiKeyError = "required" | "too_long";

export interface ModelSourceDraftInput {
  readonly name: string;
  readonly baseUrl: string;
  readonly apiKey: string;
}

export interface ModelSourceValidationResult {
  readonly nameBytes: number;
  readonly nameError: ModelSourceNameError | null;
  readonly baseUrlError: ModelSourceBaseUrlError | null;
  readonly apiKeyError: ModelSourceApiKeyError | null;
  readonly valid: boolean;
}

const utf8Encoder = new TextEncoder();
const controlCharPattern = /[\u0000-\u001f\u007f-\u009f]/;
const whitespaceOrControlPattern = /[\s\u0000-\u001f\u007f-\u009f]/;
const httpSchemePrefixPattern = /^https?:\/\//i;
const invalidPercentEscapePattern = /%(?![0-9a-fA-F]{2})/;

export function utf8ByteLength(value: string): number {
  return utf8Encoder.encode(value).length;
}

function hasAuthorityUserinfo(rawUrl: string): boolean {
  const schemeEnd = rawUrl.indexOf("://");
  if (schemeEnd < 0) return false;
  const afterScheme = rawUrl.slice(schemeEnd + 3);
  const authorityEnd = afterScheme.search(/[/?#]/);
  const authority = authorityEnd >= 0 ? afterScheme.slice(0, authorityEnd) : afterScheme;
  return authority.includes("@");
}

function isValidApiBaseUrl(raw: string): boolean {
  if (
    !raw ||
    !httpSchemePrefixPattern.test(raw) ||
    whitespaceOrControlPattern.test(raw) ||
    invalidPercentEscapePattern.test(raw) ||
    raw.includes("#")
  ) {
    return false;
  }
  if (hasAuthorityUserinfo(raw)) {
    return false;
  }
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return false;
  }
  return (
    (parsed.protocol === "http:" || parsed.protocol === "https:") &&
    Boolean(parsed.hostname) &&
    !parsed.username &&
    !parsed.password &&
    !parsed.hash
  );
}

export function validateModelSourceDraft(
  draft: ModelSourceDraftInput,
  options: { readonly canKeepApiKey: boolean },
): ModelSourceValidationResult {
  const trimmedName = draft.name.trim();
  const trimmedBaseUrl = draft.baseUrl.trim();
  const trimmedApiKey = draft.apiKey.trim();

  const nameBytes = utf8ByteLength(trimmedName);
  let nameError: ModelSourceNameError | null = null;
  if (!trimmedName) {
    nameError = "required";
  } else if (controlCharPattern.test(trimmedName)) {
    nameError = "invalid_chars";
  } else if (nameBytes > MAX_MODEL_SOURCE_NAME_BYTES) {
    nameError = "too_long";
  }

  let baseUrlError: ModelSourceBaseUrlError | null = null;
  if (!trimmedBaseUrl) {
    baseUrlError = "required";
  } else if (utf8ByteLength(trimmedBaseUrl) > MAX_MODEL_SOURCE_BASE_URL_BYTES) {
    baseUrlError = "too_long";
  } else if (!isValidApiBaseUrl(trimmedBaseUrl)) {
    baseUrlError = "invalid";
  }

  let apiKeyError: ModelSourceApiKeyError | null = null;
  if (!trimmedApiKey) {
    if (!options.canKeepApiKey) {
      apiKeyError = "required";
    }
  } else if (utf8ByteLength(trimmedApiKey) > MAX_MODEL_SOURCE_API_KEY_BYTES) {
    apiKeyError = "too_long";
  }

  return {
    nameBytes,
    nameError,
    baseUrlError,
    apiKeyError,
    valid: nameError === null && baseUrlError === null && apiKeyError === null,
  };
}
