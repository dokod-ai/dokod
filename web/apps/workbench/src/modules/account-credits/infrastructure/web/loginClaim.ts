import type { LoginClaimResult } from "../../ports/accountCreditsPort";

const claimTimeoutMs = 10_000;

/** Claims the first-login grant once through the cookie-authenticated Commerce API on this origin. */
export async function claimLoginCredits(signal: AbortSignal): Promise<LoginClaimResult> {
  const response = await fetch("/api/commerce/v1/credits/login-claim", {
    method: "POST",
    credentials: "same-origin",
    headers: { "content-type": "application/json" },
    body: "{}",
    signal: AbortSignal.any([signal, AbortSignal.timeout(claimTimeoutMs)]),
  });
  if (response.status !== 200) {
    await response.body?.cancel();
    throw new Error(`login-claim failed with status ${response.status}`);
  }
  const payload: unknown = await response.json();
  if (!payload || typeof payload !== "object" || typeof (payload as { claimed?: unknown }).claimed !== "boolean")
    throw new Error("login-claim response is invalid");
  return { creditsChanged: (payload as { claimed: boolean }).claimed };
}
