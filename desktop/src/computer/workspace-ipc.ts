import { attachTerminal, type TerminalRequest } from "./agent-terminal.ts";
import type { Session } from "@dokod/auth";
import { app, ipcMain, type BrowserWindow } from "electron";
import { ControlError } from "../../daemon/src/control-contract.ts";
import { DaemonUnavailableError } from "../../daemon/src/control-client.ts";
import { defaultEndpoints } from "../../daemon/src/config.ts";
import type { DesktopDaemon } from "./daemon.ts";
import { diskAccess } from "./disk-access-window.ts";
import { localComputer } from "./computer.ts";
import type { Relocation } from "../app/install-location.ts";
import { appOrigin } from "../app/main-window.ts";

export function registerWorkspaceIpc(
  getWindow: () => BrowserWindow | null,
  currentSession: () => Promise<Session>,
  daemon: DesktopDaemon,
  relocation?: Relocation,
) {
  // A development workbench has its own session. The installed login
  // item reads the production session and must not act for this page.
  // The login item would also outlive a disk image it points into.
  const workspace = appOrigin === defaultEndpoints.appOrigin && !relocation ? localComputer({
    daemon,
    currentSession,
    diskAccess(signal, interactive) {
      if (interactive && !getWindow()?.isVisible())
        throw new ControlError("FAILED_PRECONDITION", "Open dokod to grant Full Disk Access");
      return diskAccess(signal, interactive);
    },
  }) : undefined;

  // Only the workbench main frame can request a local operation. Browser
  // panels, embedded frames and the recovery document have no such access.
  function trusted(event: Electron.IpcMainEvent | Electron.IpcMainInvokeEvent) {
    const frame = event.senderFrame;
    return frame && event.sender === getWindow()?.webContents &&
      frame === event.sender.mainFrame && new URL(frame.url).origin === appOrigin;
  }

  ipcMain.on("workspace:progress", event => {
    if (trusted(event) && workspace) event.reply("workspace:progress", daemon.installProgress);
  });

  ipcMain.on("agent-login:attach", async (event, request: TerminalRequest) => {
    const [port] = event.ports;
    if (!port) return;
    const state = trusted(event) && workspace ? await workspace.status().catch(() => null) : null;
    if (state && "agentSocket" in state && state.agentSocket && state.registration.computerId === request?.computerId) {
      attachTerminal(port, request, state.agentSocket);
    } else {
      port.postMessage("error");
      port.close();
    }
  });

  for (const action of ["initialization", "status", "start", "stop", "diskAccess", "openDiskSettings"] as const) {
    ipcMain.handle(`workspace:${action}`, async (event, accountId?: string) => {
      if (!trusted(event)) {
        return { code: "PERMISSION_DENIED" };
      }
      if (!workspace) {
        // The page still offers to connect this Mac; moving the app comes first.
        if (action === "start") await relocation?.offer();
        return { code: "FAILED_PRECONDITION" };
      }
      try {
        if (action === "initialization")
          return { code: "OK", data: await workspace.initialization(accountId ?? "") };
        if (accountId !== undefined && (await currentSession()).accountId !== accountId)
          return { code: "UNAUTHENTICATED" };
        const state = action === "start" ? await workspace.start(accountId) : await workspace[action]();
        if (!state || !("services" in state)) return { code: "OK", data: state };
        const { component, registration, desired, channel, gateway, remoteExecutionAvailable, connectionPath, message } = state;
        return {
          code: "OK",
          data: {
            version: app.getVersion(), component, registration, desired, channel,
            gateway: gateway ? "listening" : "stopped", remoteExecutionAvailable,
            ...(connectionPath ? { connectionPath } : {}),
            ...(channel === "sign-in-required" && message ? { message } : {}),
          },
        };
      } catch (error) {
        // Daemon diagnostics can include local file paths and CLI instructions.
        if (error instanceof Error && error.name === "AbortError") return { code: "CANCELLED" };
        if (error instanceof ControlError) return { code: error.code };
        if (error instanceof DaemonUnavailableError) return { code: "UNAVAILABLE", errmsg: error.message };
        return { code: "UNAVAILABLE", errmsg: "Local Workspace operation failed. Check the connection and retry." };
      }
    });
  }
  return workspace;
}
