// Whether a missing/uninstalled Agent should block the composer. While the
// Cloud Computer directory is still loading its first snapshot, "no snapshot" means
// unknown, not "not installed", so the composer stays usable.
export function composerBlocksForInstallation(input: {
  notInstalled: boolean;
  hasSnapshot: boolean;
  directoryPhase: "loading" | "ready" | "error";
  allowInstallDraft: boolean;
}): boolean {
  if (input.allowInstallDraft) return false;
  if (!input.hasSnapshot && input.directoryPhase === "loading") return false;
  return input.notInstalled;
}
