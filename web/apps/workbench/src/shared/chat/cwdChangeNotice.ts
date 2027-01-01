/** What the continuation notice after a scheduled directory change shows. */
export interface CwdChangeNotice {
  /** The notice title: a move to another computer's Workspace says so, a change on the same Workspace names the directory. */
  readonly titleKey: "common.chat.messages.workspaceChanged" | "common.chat.messages.cwdChanged";
  /** The computer whose Workspace the Thread moved to; empty for a change on the same Workspace. */
  readonly computerId: string;
  /** That computer's display name; empty while the directory does not know it. */
  readonly computerName: string;
  readonly cwd: string;
}

export function cwdChangeNotice(
  continuation:
    | { readonly kind?: string; readonly cwd?: string; readonly computerId?: string }
    | null
    | undefined,
  resolveComputerName: ((computerId: string) => string | undefined) | undefined,
): CwdChangeNotice | null {
  if (continuation?.kind !== "cwd_change") return null;
  const computerId = continuation.computerId?.trim() ?? "";
  return {
    titleKey: computerId ? "common.chat.messages.workspaceChanged" : "common.chat.messages.cwdChanged",
    computerId,
    computerName: computerId ? (resolveComputerName?.(computerId)?.trim() ?? "") : "",
    cwd: continuation.cwd?.trim() ?? "",
  };
}
