/** A file a reply delivered. The desktop client checks with the Server that it did before touching the disk. */
export interface DesktopRunFileRequest {
  readonly threadId: string;
  readonly messageId: string;
  readonly path: string;
}

/** `UNAVAILABLE` is worth another try; every other failure is an answer. */
export type DesktopRunFileReply<T> =
  | { readonly code: "OK"; readonly data: T }
  | { readonly code: string; readonly data?: undefined };

export interface DesktopRunFilesBridge {
  /** This Mac, as the signed-in account registered it. */
  computerId(): Promise<string | undefined>;
  stat(request: DesktopRunFileRequest): Promise<DesktopRunFileReply<{ readonly size: number }>>;
  read(request: DesktopRunFileRequest): Promise<DesktopRunFileReply<{ readonly bytes: Uint8Array<ArrayBuffer>; readonly modifiedAtMs: number }>>;
}

interface DesktopShellWindow {
  readonly dokodDesktop?: { readonly runFiles?: DesktopRunFilesBridge };
}

/** Absent in every ordinary browser and in desktop clients that predate it. */
export function desktopRunFilesBridge(): DesktopRunFilesBridge | null {
  const bridge = (globalThis.window as DesktopShellWindow | undefined)?.dokodDesktop?.runFiles;
  return typeof bridge?.computerId === "function" && typeof bridge.stat === "function" && typeof bridge.read === "function" ? bridge : null;
}

const computerIdTimeoutMs = 1_000;

/**
 * The Mac whose dokod.app shows this page. Undefined in every ordinary browser, on a Mac without
 * the local computer, and when the desktop client does not answer in time: a message still sends.
 */
export async function desktopComputerId(): Promise<string | undefined> {
  const bridge = desktopRunFilesBridge();
  if (!bridge) return undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      bridge.computerId(),
      new Promise<undefined>(resolve => { timer = setTimeout(resolve, computerIdTimeoutMs, undefined); }),
    ]);
  } catch {
    return undefined;
  } finally {
    clearTimeout(timer);
  }
}
