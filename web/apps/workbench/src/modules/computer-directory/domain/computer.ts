import type { Computer } from "@dokod/sdk";
import { t } from "../../../i18n";

/** A computer directory record. Card metrics are kept apart from it. */
export type ComputerRecord = Omit<Computer, "metrics">;

/** A Cloud Computer, with its own Workspace files and terminal. */
export function isCloudComputer(kind: string): boolean {
  return kind === "cloud";
}

/** The user's own Mac registered to dokod. It has no dokod sandbox lifecycle. */
export function isLocalComputer(kind: string): boolean {
  return kind === "local";
}

/** Why a computer takes no work now. */
export type ComputerUnavailable = "suspended" | "offline";

/**
 * Null when work can be put on the computer. A Cloud Computer suspended past the plan refuses to start, and nobody
 * but its owner can bring an offline Mac back; a sleeping Cloud Computer wakes, so it takes work.
 */
export function computerUnavailable(
  computer: { readonly kind: string; readonly status: string; readonly scheduledDeletion?: { readonly reason: string } },
): ComputerUnavailable | null {
  if (computer.scheduledDeletion?.reason === "plan_limit") return "suspended";
  return isLocalComputer(computer.kind) && computer.status === "offline" ? "offline" : null;
}

/** The directory split into cloud computers and local computers. */
export function computerDirectoryGroups<T extends { readonly kind: string }>(computers: readonly T[]) {
  return {
    cloud: computers.filter((item) => isCloudComputer(item.kind)),
    local: computers.filter((item) => isLocalComputer(item.kind)),
  };
}

/** Names follow the create API: trimmed, 1–128 Unicode characters, no controls. */
export function acceptedComputerName(
  input: string,
): { ok: true; name: string } | { ok: false; reason: string } {
  const name = input.trim();
  const characters = [...name];
  const control = characters.some((character) => {
    const code = character.codePointAt(0) ?? 0;
    return code < 32 || code === 127;
  });
  if (!name || characters.length > 128 || control) {
    return { ok: false, reason: t("workspaces.validation.nameInvalid") };
  }
  return { ok: true, name };
}

/**
 * The dokod computer directory is ordered by creation time ascending. Keep the
 * newest computer as the implicit choice when the user has not selected one.
 */
export function mostRecentComputer<T>(computers: readonly T[]): T | undefined {
  return computers.length ? computers[computers.length - 1] : undefined;
}

export function computerLabel(computer: { readonly computerId: string }): string {
  return t("common.computer.label", { shortId: computer.computerId.slice(0, 6) });
}

/** The computer title. Uses the persisted computer name once loaded, falling back to its directory label. */
export function computerTitle(
  computer: { readonly computerId: string; readonly name?: string },
  computers?: readonly { readonly computerId: string }[],
): string {
  const name = computer.name?.trim() ?? "";
  if (!name) {
    return computers ? computerName(computer.computerId, computers) : computerLabel(computer);
  }
  return name;
}

/** Picks the lowest unused localized default computer name ("Cloud computer N"). */
export function nextComputerName(
  existingNames: ReadonlySet<string>,
  format: (number: number) => string,
): string {
  // With distinct names, at most size + 1 candidates can be needed.
  const first = format(1);
  if (!existingNames.has(first)) return first;
  for (let number = 2; number <= existingNames.size + 1; number += 1) {
    const name = format(number);
    if (name === first) break;
    if (!existingNames.has(name)) return name;
  }

  // A translation missing {{number}} can keep returning the same name.
  let suffix = 1;
  while (existingNames.has(`${first} ${suffix}`)) suffix += 1;
  return `${first} ${suffix}`;
}

/**
 * The computer name people see everywhere: "Cloud computer N", numbered by
 * creation order within the account's computer directory (ordered by creation
 * time ascending). Deleting an earlier computer renumbers later ones; a computer
 * missing from the directory falls back to its short-ID label.
 */
export function computerName(
  computerId: string,
  computers: readonly { readonly computerId: string }[],
): string {
  const index = computers.findIndex((computer) => computer.computerId === computerId);
  if (index < 0) return computerLabel({ computerId });
  return t("common.computer.name", { number: index + 1 });
}
