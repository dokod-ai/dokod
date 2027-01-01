import { createDecorator } from "@dokod/infra/di";

export type DesktopUpdate =
  | { status: "idle"; version?: never }
  | { status: "downloading"; version: string; percent: number }
  | { status: "available" | "preparing" | "ready" | "installing" | "error"; version: string };

export interface DesktopUpdaterBridge {
  getState(): Promise<DesktopUpdate>;
  onStateChange(listener: (state: DesktopUpdate) => void): () => void;
  download(): Promise<void>;
  restart(): Promise<void>;
  /** Looks for a release now. Older shells only look on their own schedule. */
  check?(): Promise<void>;
}

export interface DesktopUpdateService {
  readonly _serviceBrand: undefined;
  /** `looked` turns true once the shell has answered the latest `check()`. */
  readonly store: { readonly state: DesktopUpdate; readonly pending: boolean; readonly looked: boolean };
  activate(): Promise<void>;
  /** Asks the shell for the newest release and settles once it has answered. */
  check(): Promise<void>;
}

export const IDesktopUpdate = createDecorator<DesktopUpdateService>("dokod-desktop-update");

interface DesktopShellWindow {
  readonly dokodDesktop?: { readonly updater?: DesktopUpdaterBridge };
}

export function desktopUpdaterBridge(): DesktopUpdaterBridge | null {
  const bridge = (globalThis.window as DesktopShellWindow | undefined)?.dokodDesktop?.updater;
  if (!bridge || typeof bridge.getState !== "function" || typeof bridge.onStateChange !== "function"
    || typeof bridge.download !== "function" || typeof bridge.restart !== "function") return null;
  return bridge;
}
