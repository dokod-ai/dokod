import { TerminalOpenError } from "@dokod/sdk";
import type { WorkspaceSnapshot, WorkspaceTerminalSink } from "../contract";
import {
  isCloudComputer,
} from "../../computer-directory/contract";
import {
  workspaceDefaultDirectory,
  workspaceIsRunning,
  type Computer,
} from "../domain/workspace";
import type { TerminalCloseReason, TerminalStream, TerminalTransport } from "../ports/terminalTransport";
import type { WorkspacePort } from "../ports/workspacePort";
import { t } from "../../../i18n";
import { computerTimeUsedUpMessage, errorMessage, planUpgradeRefusalOf } from "../../../shared/errors";

/** WebSocket admission plus the sandbox shell start; the server-side wake is not included. */
const openTimeoutMs = 30_000;
/** Output kept for a view that subscribes after the terminal started. */
const replayLimit = 512 * 1024;

/** Reasons the user can neither tell apart nor act on differently read as a lost connection. */
const closeTextKeys: Readonly<Record<TerminalCloseReason, string>> = {
  unauthorized: "workspaces.execution.terminalUnauthorized",
  unavailable: "workspaces.execution.terminalUnavailable",
  timeout: "workspaces.execution.terminalTimedOut",
  ended: "workspaces.execution.terminalEnded",
  disconnected: "workspaces.execution.terminalDisconnected",
  invalid_message: "workspaces.execution.terminalDisconnected",
  invalid_address: "workspaces.execution.terminalDisconnected",
  canceled: "workspaces.execution.terminalDisconnected",
};

export interface RuntimeDirectory {
  find(id: string): Computer | undefined;
  statusOf(id: string): string;
  markRunning(id: string): void;
}

/**
 * One terminal, opened only by the user's connect action. Owns `terminal`
 * and the terminal's wake activity. It survives tab switches and view
 * remounts; a dropped connection becomes an error the user reconnects from.
 * Nothing reconnects in the background.
 */
export class WorkspaceTerminalSession {
  private stream: TerminalStream | null = null;
  /** Bumped whenever the current terminal is replaced, so late results are ignored. */
  private generation = 0;
  private size = { cols: 80, rows: 24 };
  private output: Uint8Array[] = [];
  private outputBytes = 0;
  private readonly sinks = new Set<WorkspaceTerminalSink>();

  constructor(
    private readonly store: Pick<WorkspaceSnapshot, "terminal">,
    private readonly port: WorkspacePort,
    private readonly transport: TerminalTransport,
    private readonly directory: RuntimeDirectory,
    private readonly signal: AbortSignal,
  ) {}

  /** Connect, wake or reconnect. Any previous terminal is closed first. */
  async connect(id: string, directory: string): Promise<void> {
    const terminal = this.store.terminal;
    if (this.signal.aborted || !id) return;
    if (terminal.computerId === id && terminal.directory === directory && terminal.phase === "connecting")
      return;
    const generation = ++this.generation;
    this.drop();
    this.clearOutput();
    terminal.computerId = id;
    terminal.directory = directory;
    terminal.phase = "connecting";
    terminal.error = "";
    terminal.refusal = "";
    terminal.exitCode = null;
    terminal.waking = !workspaceIsRunning(this.directory.statusOf(id));
    const current = () => !this.signal.aborted && generation === this.generation;
    try {
      const access = await this.port.openTerminal(id, this.signal);
      if (!current()) return;
      this.directory.markRunning(id);
      terminal.waking = false;
      const defaultDirectory = workspaceDefaultDirectory(this.directory.find(id));
      const stream = await this.transport.open(
        access,
        { ...this.size, ...(directory === defaultDirectory ? {} : { directory }) },
        (bytes) => {
          if (current()) this.emit(bytes);
        },
        AbortSignal.any([this.signal, AbortSignal.timeout(openTimeoutMs)]),
      );
      if (!current()) {
        stream.close();
        return;
      }
      this.stream = stream;
      terminal.phase = "open";
      void stream.ended.then((end) => {
        if (!current()) return;
        this.stream = null;
        if (end.kind === "exit") {
          terminal.phase = "exited";
          terminal.exitCode = end.code;
        } else {
          terminal.phase = "error";
          terminal.error = t(closeTextKeys[end.reason]);
          void this.explainDrop(id, current);
        }
      });
    } catch (error) {
      if (!current()) return;
      terminal.phase = "error";
      terminal.error = error instanceof TerminalOpenError ? t(closeTextKeys[error.reason]) : errorMessage(error);
      terminal.refusal = planUpgradeRefusalOf(error);
      terminal.waking = false;
    }
  }

  /** A Cloud Computer paused for used-up time drops its terminals: that, not the connection, is what the user is told. */
  private async explainDrop(id: string, current: () => boolean): Promise<void> {
    const computer = this.directory.find(id);
    if (!computer || !isCloudComputer(computer.kind)) return;
    const usedUp = await this.port.timeUsedUp(this.signal).catch(() => false);
    const terminal = this.store.terminal;
    if (!usedUp || !current() || terminal.phase !== "error") return;
    terminal.error = computerTimeUsedUpMessage();
    terminal.refusal = "time";
  }

  write(bytes: Uint8Array): void {
    if (this.store.terminal.phase === "open") this.stream?.write(bytes);
  }

  resize(cols: number, rows: number): void {
    if (cols <= 0 || rows <= 0) return;
    this.size = { cols, rows };
    if (this.store.terminal.phase === "open") this.stream?.resize(this.size);
  }

  subscribe(sink: WorkspaceTerminalSink): () => void {
    for (const chunk of this.output) sink.write(chunk);
    this.sinks.add(sink);
    return () => {
      this.sinks.delete(sink);
    };
  }

  /** The Workspace left the directory. */
  forget(id: string): void {
    if (this.store.terminal.computerId !== id) return;
    this.generation += 1;
    this.drop();
    this.clearOutput();
    const terminal = this.store.terminal;
    terminal.computerId = "";
    terminal.directory = "";
    terminal.phase = "idle";
    terminal.error = "";
    terminal.refusal = "";
    terminal.exitCode = null;
    terminal.waking = false;
  }

  dispose(): void {
    this.generation += 1;
    this.drop();
  }

  private drop(): void {
    const stream = this.stream;
    this.stream = null;
    stream?.close();
  }

  private emit(bytes: Uint8Array): void {
    this.output.push(bytes);
    this.outputBytes += bytes.length;
    while (this.outputBytes > replayLimit && this.output.length > 1) {
      this.outputBytes -= this.output.shift()?.length ?? 0;
    }
    for (const sink of this.sinks) sink.write(bytes);
  }

  private clearOutput(): void {
    this.output = [];
    this.outputBytes = 0;
    for (const sink of this.sinks) sink.reset();
  }
}
