import { t } from "../../../i18n";
import type { LoginTerminalConnection, LoginTerminalPort } from "./loginTerminal";

interface LocalLogin {
  connect(
    request: { computerId: string; agentKey: string; adapterDigest: string; loginId: string; rows: number; cols: number },
    callbacks: Parameters<LoginTerminalPort["connect"]>[2],
  ): LoginTerminalConnection;
}

/** The sign-in terminal only opens in the dokod app on the Mac itself; nothing failed, the user continues there. */
export class TargetMacLoginError extends Error {}

export async function localLoginTerminal(computerId: string): Promise<LocalLogin> {
  const desktop = (globalThis.window as unknown as { dokodDesktop?: {
    localWorkspace?: { status(): Promise<{data?: {registration?: {computerId?: string}}}> };
    agentLogin?: LocalLogin;
  } } | undefined)?.dokodDesktop;
  if (desktop?.agentLogin && (await desktop.localWorkspace?.status())?.data?.registration?.computerId === computerId)
    return desktop.agentLogin;
  throw new TargetMacLoginError(t("computers.management.loginTerminal.targetMac"));
}
