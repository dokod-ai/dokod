declare const __DOKOD_APPLE_TEAM_ID__: string | undefined;

const teamIdPattern = /^[A-Z0-9]{10}$/;

export function resolveTeamId(raw: string | undefined): string | undefined {
  const value = raw?.trim();
  if (!value) return undefined;
  if (!teamIdPattern.test(value)) {
    throw new Error("Invalid DOKOD_APPLE_TEAM_ID: expected 10-character Apple Team ID");
  }
  return value;
}

/**
 * Apple Developer Team ID injected at build time (`DOKOD_APPLE_TEAM_ID`).
 * Undefined for local ad-hoc builds without a Developer ID signing team.
 */
export const teamId: string | undefined = resolveTeamId(
  typeof __DOKOD_APPLE_TEAM_ID__ === "string"
    ? __DOKOD_APPLE_TEAM_ID__
    : process.env.DOKOD_APPLE_TEAM_ID,
);

/**
 * A code signature requirement for a dokod program with this identifier.
 * Official signed builds enforce the injected Developer ID Team OU;
 * ad-hoc builds without a Team ID match the program identifier only.
 */
export function signedBy(identifier: string, team: string | null = teamId ?? null): string {
  return team
    ? `anchor apple generic and certificate leaf[subject.OU] = "${team}" and identifier "${identifier}"`
    : `identifier "${identifier}"`;
}
