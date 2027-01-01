import { dokodRequestTimeoutMs } from "@dokod/sdk";
import { t } from "../i18n";
import { raceWithAbort } from "./raceWithAbort.ts";

export const defaultPublicOrigin = "https://dokod.ai";

/** The origin users open this deployment at; it is the only origin allowed to return from sign-in. */
export function webPublicOrigin(config: Record<string, unknown> | null): string {
  const value = config?.publicOrigin;
  if (value === undefined) return defaultPublicOrigin;
  if (typeof value !== "string" || new URL(value).origin !== value || !value.startsWith("https://"))
    throw new Error(t("common.requestErrors.webConfigInvalid"));
  return value;
}

/**
 * The Account application this deployment signs users into (the Worker's `ACCOUNT_APP_ID`). The sign-in
 * modal and the account center only run after the web config has loaded, so it is read synchronously;
 * a missing or malformed value is a deployment error, never silently replaced by another deployment's id.
 */
export function webAccountAppId(): string {
  const value = peekWebConfig()?.accountAppId;
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(value))
    throw new Error(t("common.requestErrors.webConfigInvalid"));
  return value;
}

export const defaultWebsitePath = "/home";

/** The root can redirect signed-in users back to the workbench. */
export function websitePath(): string {
  const value = peekWebConfig()?.websitePath;
  return typeof value === "string" && /^\/[^/\\?#]/.test(value) ? value : defaultWebsitePath;
}

export function websiteUrl(): string {
  const value = peekWebConfig()?.websiteUrl;
  return typeof value === "string" && /^https:\/\/[^/?#]+/.test(value) ? value : websitePath();
}

let cachedWebConfig: Record<string, unknown> | null = null;
let inflightDefaultWebConfig: Promise<Record<string, unknown>> | null = null;

/**
 * Reads runtime public config inlined into `index.html` by the Task
 * (`<script type="application/json" id="dokod-web-config">`).
 * Returns null in dev or when not yet inlined so callers fall back to `/web-config.json`.
 */
export function readInlinedWebConfig(): Record<string, unknown> | null {
  if (typeof document === "undefined") return null;
  const element = document.getElementById("dokod-web-config");
  const raw = element?.textContent?.trim();
  if (!raw || !raw.startsWith("{")) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      cachedWebConfig = parsed as Record<string, unknown>;
      return cachedWebConfig;
    }
    return null;
  } catch {
    return null;
  }
}

export function peekWebConfig(): Record<string, unknown> | null {
  return cachedWebConfig ?? readInlinedWebConfig();
}

/**
 * Loads `/web-config.json` (static public config, not an API envelope).
 * Reuses the inlined JSON or prior resolved config when present, falling back to a bounded fetch in dev.
 */
export async function loadWebConfig(
  signal: AbortSignal,
  fetcher: typeof fetch = fetch,
): Promise<Record<string, unknown>> {
  const existing = fetcher === fetch ? peekWebConfig() : readInlinedWebConfig();
  if (existing) return existing;

  if (fetcher === fetch && inflightDefaultWebConfig) return raceWithAbort(inflightDefaultWebConfig, signal);

  const run = async (): Promise<Record<string, unknown>> => {
    const timeoutController = new AbortController();
    const timer = setTimeout(() => timeoutController.abort(), dokodRequestTimeoutMs);
    const combined =
      fetcher === fetch ? timeoutController.signal : AbortSignal.any([signal, timeoutController.signal]);
    try {
      const response = await fetcher("/web-config.json", {
        method: "GET",
        credentials: "same-origin",
        cache: "no-store",
        signal: combined,
      });
      if (!response.ok) {
        throw new Error(t("common.requestErrors.webConfigLoadFailed"));
      }
      const parsed: unknown = await response.json().catch(() => null);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        throw new Error(t("common.requestErrors.webConfigInvalid"));
      }
      const record = parsed as Record<string, unknown>;
      if (fetcher === fetch) {
        cachedWebConfig = record;
      }
      return record;
    } catch (error) {
      if (timeoutController.signal.aborted && !signal.aborted) {
        throw new Error(t("common.requestErrors.webConfigTimeout"));
      }
      throw error;
    } finally {
      clearTimeout(timer);
    }
  };

  if (fetcher !== fetch) {
    return run();
  }

  const shared = run().finally(() => {
    if (inflightDefaultWebConfig === shared) {
      inflightDefaultWebConfig = null;
    }
  });
  inflightDefaultWebConfig = shared;
  return raceWithAbort(shared, signal);
}
