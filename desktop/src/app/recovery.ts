export type RecoveryStep = "reload" | "error-page";

/**
 * A renderer crash gets one silent reload. If it crashes again the shell stops
 * pretending it can recover and shows the local error page, which at least the
 * user can act on.
 */
export function recoveryStep(previousCrashes: number): RecoveryStep {
  return previousCrashes === 0 ? "reload" : "error-page";
}

export interface LoadFailure {
  readonly url: string;
  readonly isMainFrame: boolean;
  readonly errorCode: number;
  readonly errorPageUrl: string;
}

/** -3 is ERR_ABORTED: a navigation the page itself replaced on purpose. */
const abortedErrorCode = -3;

/** -106 is ERR_INTERNET_DISCONNECTED: the one load failure that is surely the network's. */
export const offlineErrorCode = -106;

export function showsErrorPage(failure: LoadFailure): boolean {
  if (!failure.isMainFrame) return false;
  if (failure.errorCode === abortedErrorCode) return false;
  // The error page failing to load would reload itself forever.
  return !failure.url.startsWith(failure.errorPageUrl);
}

/**
 * Where the error page's retry goes: back to the workbench address that failed,
 * so a deep link survives the detour. Anything off the app's origin (a blank
 * window, the error page itself) retries the workbench home.
 */
export function retryTarget(url: string, appOrigin: string, appUrl: string): string {
  try {
    if (new URL(url).origin === appOrigin) return url;
  } catch {
    // Not a URL: nothing to return to.
  }
  return appUrl;
}
