import {
  createTelemetryReporter,
  createWebId,
  isWebId,
  parseDataFinderConfig,
  type TelemetryFetcher,
  type TelemetryProperties,
} from "@dokod/telemetry";
import { isDesktopShell } from "../desktopShell.ts";
import { readSharedCookie, writeSharedCookie } from "../sharedCookie.ts";
import { peekWebConfig } from "../webConfig.ts";

/** `unknown`: the account read failed, so the visitor may or may not have a session. */
export type AnalyticsAuthState = "signed_in" | "signed_out" | "unknown";

export interface WebAnalytics {
  /** Says who later events, and the ones waiting since the page opened, belong to. */
  identify(authState: AnalyticsAuthState, accountId?: string): void;
  track(name: string, properties?: TelemetryProperties): void;
  /** Sends what is waiting when the page is hidden or left. */
  flushOnLeave(): void;
}

export const WEB_ID_COOKIE_NAME = "dokod_web_id";

/** Reports to DataFinder from the browser; a deployment without a config reports nothing and stores no id. */
export function createWebAnalytics(options: { webBuild: string; fetcher?: TelemetryFetcher }): WebAnalytics {
  const reporter = createTelemetryReporter({
    fetcher: options.fetcher,
    mode: "cors",
    credentials: "omit",
    defaultFlushOptions: { keepalive: true },
    commonProperties: {
      event_source: "web",
      shell_kind: isDesktopShell() ? "desktop" : "web",
      web_build: options.webBuild,
    },
    onDeliveryFailed: (reason, eventCount) => {
      console.warn("[dokod] Analytics events were not delivered:", reason, eventCount);
    },
  });
  // Kept in memory as well, so a browser that refuses cookies has one id per page.
  let webId = "";
  let identified = false;

  const currentWebId = (): string => {
    if (webId) return webId;
    const stored = readSharedCookie(WEB_ID_COOKIE_NAME);
    webId = isWebId(stored) ? stored : createWebId();
    // Written on every visit: it renews the year, and the 7 days Safari allows.
    writeSharedCookie(WEB_ID_COOKIE_NAME, webId);
    return webId;
  };

  const identify = (authState: AnalyticsAuthState, accountId?: string): void => {
    const config = parseDataFinderConfig(peekWebConfig()?.dataFinder);
    identified = true;
    reporter.activate({
      webId: config ? currentWebId() : "",
      accountId,
      config,
      commonProperties: { auth_state: authState },
    });
  };

  return {
    identify,
    track: (name, properties) => reporter.track(name, properties),
    flushOnLeave() {
      const flush = () => void reporter.flush({ keepalive: true });
      document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "hidden") flush();
      });
      window.addEventListener("pagehide", () => {
        // The account read has not answered, and this page will not see its answer.
        if (!identified) identify("unknown");
        flush();
      });
    },
  };
}
