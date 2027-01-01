export interface LoginTerminalConnection {
  write(data: Uint8Array): void;
  resize(rows: number, cols: number): void;
  close(): void;
}

/** The terminal owns only opaque bytes; official account sign-in owns the interaction. */
export interface LoginTerminalPort {
  connect(
    grant: { websocketUrl: string; accessToken: string },
    size: { rows: number; cols: number },
    callbacks: {
      open(): void;
      data(bytes: Uint8Array): void;
      close(code: number): void;
      error(): void;
    },
  ): LoginTerminalConnection;
}
