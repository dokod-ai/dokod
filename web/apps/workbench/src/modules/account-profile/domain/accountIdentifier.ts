export interface AccountLoginIdentity {
  readonly provider: string;
  readonly display: string;
}

export type BareLoginProvider = "github" | "google" | "apple" | "wechat";

const PROVIDER_FALLBACK_ORDER = ["phone", "github", "google", "apple", "wechat"] as const;
const BARE_LOGIN_PROVIDERS = new Set<BareLoginProvider>(["github", "google", "apple", "wechat"]);

export function parseBareLoginProvider(value: string): BareLoginProvider | null {
  const normalized = value.trim().toLowerCase();
  return BARE_LOGIN_PROVIDERS.has(normalized as BareLoginProvider)
    ? (normalized as BareLoginProvider)
    : null;
}

function normalizeIdentifier(value: string): string {
  return value.trim();
}

function matchesMaskedPattern(masked: string, plain: string): boolean {
  if (!masked.includes("*")) return false;
  const segments = masked.toLowerCase().split(/\*+/);
  if (segments.every((seg) => seg.length === 0)) return false;
  const pattern = new RegExp(
    `^${segments.map((seg) => seg.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join(".*")}$`,
  );
  return pattern.test(plain.toLowerCase());
}

function isDistinctFromDisplayName(candidate: string, displayName: string): boolean {
  const normalizedName = displayName.trim();
  if (!normalizedName) return true;
  if (candidate.toLowerCase() === normalizedName.toLowerCase()) return false;
  if (matchesMaskedPattern(candidate, normalizedName)) return false;
  if (matchesMaskedPattern(normalizedName, candidate)) return false;
  return true;
}

function looksLikeEmail(value: string): boolean {
  const atIndex = value.indexOf("@");
  return atIndex > 0 && atIndex < value.length - 1 && !/\s/.test(value);
}

/**
 * Picks the secondary account identifier shown under the user's display name
 * in the avatar menu, always preferring an email address before falling back
 * to phone or another bound login account name.
 */
export function resolveAccountDisplayIdentifier(
  identities: readonly AccountLoginIdentity[],
  displayName: string,
): string {
  const valid = identities
    .map((item) => ({
      provider: item.provider.trim().toLowerCase(),
      display: normalizeIdentifier(item.display),
    }))
    .filter((item) => Boolean(item.display));

  if (valid.length === 0) return "";

  let preferred =
    valid.find((item) => item.provider === "email")?.display ??
    valid.find((item) => looksLikeEmail(item.display))?.display;

  if (!preferred) {
    for (const provider of PROVIDER_FALLBACK_ORDER) {
      const match = valid.find(
        (item) => item.provider === provider && !parseBareLoginProvider(item.display),
      );
      if (match) {
        preferred = match.display;
        break;
      }
    }
  }

  if (!preferred) {
    for (const provider of PROVIDER_FALLBACK_ORDER) {
      const match = valid.find((item) => item.provider === provider);
      if (match) {
        preferred = match.display;
        break;
      }
    }
  }

  const chosen = preferred ?? valid[0]!.display;
  return isDistinctFromDisplayName(chosen, displayName) ? chosen : "";
}
