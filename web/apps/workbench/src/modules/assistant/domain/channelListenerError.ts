export type ChannelListenerErrorKind =
  | "credentials_invalid"
  | "rate_limited"
  | "connection_failed";

export interface ChannelListenerErrorState {
  readonly kind: ChannelListenerErrorKind;
  readonly tone: "error" | "warning";
  readonly requiresReconnect: boolean;
}

/**
 * Classifies a backend channel lease `lastError` code into its user-facing
 * severity and recovery semantics. Unknown codes fall back to transient
 * `connection_failed` so raw internal codes are never rendered directly.
 */
export function classifyChannelListenerError(
  rawError: string | null | undefined,
): ChannelListenerErrorState | null {
  const code = rawError?.trim() ?? "";
  if (!code) return null;
  if (code === "credentials_invalid") {
    return {
      kind: "credentials_invalid",
      tone: "error",
      requiresReconnect: true,
    };
  }
  if (code === "rate_limited") {
    return {
      kind: "rate_limited",
      tone: "warning",
      requiresReconnect: false,
    };
  }
  return {
    kind: "connection_failed",
    tone: "warning",
    requiresReconnect: false,
  };
}
