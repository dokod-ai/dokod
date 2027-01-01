/** What dokod returns for one explicit terminal connection. */
export interface WorkspaceTerminalAccess {
  /** Same-origin relay WebSocket. */
  url: string;
  /** One-time grant, sent in the first frame and never in the URL. */
  token: string;
  expiresAt: string;
}

export interface TerminalSize {
  cols: number;
  rows: number;
  /** Absolute directory inside the Workspace root. Omitted to start at the Workspace default directory. */
  directory?: string;
}

/** Why a terminal did not open, or stopped without the shell's exit status. */
export type TerminalCloseReason =
  /** The access address is not this deployment's relay. */
  | "invalid_address"
  /** The one-time grant was refused or has expired. */
  | "unauthorized"
  /** The sandbox terminal can't be reached; the computer may have been paused. */
  | "unavailable"
  /** One side sent a frame the other can't read. */
  | "invalid_message"
  /** The relay closed normally. */
  | "ended"
  /** The connection dropped. */
  | "disconnected"
  /** Opening took longer than the host allowed. */
  | "timeout"
  /** The host aborted the opening or closed the stream. */
  | "canceled";

/** How an open terminal ended. */
export type TerminalEnd =
  | { kind: "exit"; code: number }
  | { kind: "closed"; reason: TerminalCloseReason };

export interface TerminalStream {
  /** Dropped once the stream has ended. */
  write(bytes: Uint8Array): void;
  resize(size: TerminalSize): void;
  close(): void;
  /** Settles once: the shell exited, the connection ended, or `close()`. */
  readonly ended: Promise<TerminalEnd>;
}

export interface TerminalTransport {
  /**
   * Resolves when the relay reports the sandbox terminal ready and rejects with
   * `TerminalOpenError` otherwise. `signal` bounds opening only; the stream then
   * lives until it ends or is closed.
   */
  open(
    access: WorkspaceTerminalAccess,
    size: TerminalSize,
    onData: (bytes: Uint8Array) => void,
    signal: AbortSignal,
  ): Promise<TerminalStream>;
}
