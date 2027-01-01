import { homedir } from "node:os";

import { postToDokod, type DokodClientOptions } from "../dokod-client.ts";
import {
  browserProfiles,
  chromiumDerivedKey,
  isCookieOf,
  profileCookiesPath,
  readChromiumCookies,
  websiteInCookies,
  type BrowserProfile,
  type ImportedCookie,
} from "./chromium.ts";

/** A browser profile in which the person used a website. */
export interface WebsiteSource {
  readonly profile: BrowserProfile;
  readonly cookiesPath: string;
  /** The domain that the website's cookies are under. */
  readonly site: string;
}

/** The profiles that used the website of `url`, the last one first. Each may have another account there. */
export function websiteSources(url: string, home: string = homedir()): WebsiteSource[] {
  if (!URL.canParse(url)) return [];
  const { protocol, hostname } = new URL(url);
  if ((protocol !== "https:" && protocol !== "http:") || !hostname.includes(".")) return [];
  return browserProfiles(home)
    .flatMap((profile) => {
      const cookiesPath = profileCookiesPath(profile.dir);
      const found = cookiesPath && websiteInCookies(cookiesPath, hostname);
      return found ? [{ profile, cookiesPath, ...found }] : [];
    })
    .toSorted((a, b) => b.lastUsed - a.lastUsed);
}

/** The upload may have to wake a paused Browser first. */
const UPLOAD_TIMEOUT_MS = 180_000;

const SAME_SITE = { unspecified: "", no_restriction: "None", lax: "Lax", strict: "Strict" } as const;

function cloudCookie(cookie: ImportedCookie) {
  return {
    name: cookie.name,
    value: cookie.value,
    domain: cookie.hostKey,
    path: cookie.path,
    expiresUnix: cookie.expiresAt ?? 0,
    secure: cookie.secure,
    httpOnly: cookie.httpOnly,
    sameSite: SAME_SITE[cookie.sameSite],
  };
}

export type CloudImportResult =
  | { readonly ok: true; readonly cookies: number }
  | { readonly ok: false; readonly code: "source-missing" | "keychain-unavailable" | "upload-failed" };

/** Answers a sign-in request for a tab of the cloud Browser with the cookies of its website, and of no other. */
export async function importIntoCloudTab(options: {
  readonly requestId: string;
  readonly source: WebsiteSource | undefined;
  readonly readSecret: (service: string) => Promise<string | null>;
  readonly dokod: DokodClientOptions;
}): Promise<CloudImportResult> {
  const { source } = options;
  if (!source) return { ok: false, code: "source-missing" };
  const secret = await options.readSecret(source.profile.browser.keychainService);
  if (!secret) return { ok: false, code: "keychain-unavailable" };
  const { cookies } = readChromiumCookies(source.cookiesPath, chromiumDerivedKey(secret));
  const own = cookies.filter(({ hostKey }) => isCookieOf(source.site, hostKey)).map(cloudCookie);
  if (own.length === 0) return { ok: false, code: "source-missing" };
  const reply = await postToDokod({ timeoutMs: UPLOAD_TIMEOUT_MS, ...options.dokod }, `/v1/browser/sign-in-requests/${encodeURIComponent(options.requestId)}/cookies`, { cookies: own });
  return reply.ok ? { ok: true, cookies: own.length } : { ok: false, code: "upload-failed" };
}
