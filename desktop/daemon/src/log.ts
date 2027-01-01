import { chmodSync, closeSync, copyFileSync, fchmodSync, fstatSync, ftruncateSync, openSync, readSync, writeFileSync, writeSync } from "node:fs";
import { join } from "node:path";
import { failure, gatewayRecord, vmRecord } from "./diagnostic-fields.js";
import type { Readable } from "node:stream";

// DokodDaemon's diagnostics in ~/Library/Logs/dokod (0700).
export const logPath = (root: string) => join(root, "daemon.log");
// A full log moves to daemon.log.1, so a report collected soon after an
// incident still holds up to two generations of history, about a day of busy use.
export const previousLogPath = (root: string) => `${logPath(root)}.1`;
export const LOG_LIMIT = 5 * 1024 * 1024;
const LINE_LIMIT = 2000;

// A component can relay diagnostics from its own helpers. Redact grants before logging.
const secrets: [RegExp, string][] = [
  [/eyJ[\w-]+\.[\w-]+\.[\w-]*/g, "[redacted]"],
  [/(session_id=)[^;\s"']+/gi, "$1[redacted]"],
  [/(bearer\s+)[^\s"']+/gi, "$1[redacted]"],
  [/(x-dokod-node-credential["']?\s*[:=]\s*["']?)[^\s"',;}]+/gi, "$1[redacted]"],
];
export const redact = (text: string) => secrets.reduce((value, [pattern, replacement]) => value.replace(pattern, replacement), text);

// Copy, then truncate in place, so the open descriptor keeps writing to daemon.log.
function rotate(root: string, fd: number) {
  copyFileSync(logPath(root), previousLogPath(root));
  chmodSync(previousLogPath(root), 0o600);
  ftruncateSync(fd, 0);
}

// Opens (or creates) the 0600 log in append mode, rotating it at the cap.
function openLog(root: string) {
  const fd = openSync(logPath(root), "a", 0o600);
  try {
    fchmodSync(fd, 0o600);
    let size = fstatSync(fd).size;
    if (size > LOG_LIMIT) {
      const input = openSync(logPath(root), "r");
      try {
        const tail = Buffer.alloc(LOG_LIMIT);
        const length = readSync(input, tail, 0, LOG_LIMIT, size - LOG_LIMIT);
        writeFileSync(previousLogPath(root), tail.subarray(0, length), { mode: 0o600 });
        chmodSync(previousLogPath(root), 0o600);
        ftruncateSync(fd, 0);
        size = 0;
      } finally { closeSync(input); }
    }
    return { fd, size };
  } catch (error) {
    closeSync(fd);
    throw error;
  }
}

type ComponentEvent = { event: string; [key: string]: string | number | boolean | null };
export type GatewayRecord = NonNullable<ReturnType<typeof gatewayRecord>>;

export class DaemonLog {
  private constructor(private readonly root: string, private readonly fd: number, private size: number, private readonly version: string) {}

  static open(root: string, version = "unknown") {
    const { fd, size } = openLog(root);
    return new DaemonLog(root, fd, size, version);
  }

  private pending: string[] = [];
  private flush?: NodeJS.Immediate;

  network(text: string) {
    if (this.pending.length >= 128 || Buffer.byteLength(text) > LINE_LIMIT) return;
    this.pending.push(new Date().toISOString() + " network: " + text);
    this.flush ??= setImmediate(() => this.flushNetwork());
  }

  write(source: string, text: string) {
    for (const line of text.split("\n")) {
      if (!line.trim()) continue;
      const entry = Buffer.from(`${new Date().toISOString()} ${source}: ${redact(line.slice(0, LINE_LIMIT))}\n`);
      this.append(entry);
    }
  }

  flushNetwork() {
    clearImmediate(this.flush);
    this.flush = undefined;
    const lines = this.pending.splice(0);
    try {
      for (const line of lines) this.append(Buffer.from(line + "\n"));
    } catch { /* Diagnostics must not interrupt the channel on disk failure. */ }
  }

  private append(entry: Buffer) {
    if (this.size + entry.length > LOG_LIMIT) {
      rotate(this.root, this.fd);
      this.size = 0;
      // The line naming the version at startup may be gone by now.
      this.write("daemon", `continued ${this.version} (pid ${process.pid})`);
    }
    writeSync(this.fd, entry);
    this.size += entry.length;
  }

  error(source: string, error: unknown) {
    this.write(source, failure(error));
  }

  onComponent?: (record: ComponentEvent) => void;

  component(record: ComponentEvent) {
    if (this.onComponent) this.onComponent(record);
    else this.network(JSON.stringify(record));
  }

  onGateway?: (record: GatewayRecord) => void;

  // Child messages can contain arbitrary user input, including unterminated lines.
  capture(source: string, stream: Readable, observe?: (record: GatewayRecord) => void) {
    let pending = "";
    let overflow = false;
    stream.setEncoding("utf8");
    stream.on("data", (chunk: string) => {
      let start = 0;
      for (;;) {
        const end = chunk.indexOf("\n", start);
        const part = chunk.slice(start, end < 0 ? undefined : end);
        if (pending.length + part.length > 16384) overflow = true;
        if (!overflow) pending += part;
        if (end < 0) return;
        if (!overflow && source === "gateway") {
          const record = gatewayRecord(pending);
          if (record) {
            observe?.(record);
            if (this.onGateway) this.onGateway(record);
            else this.write(source, JSON.stringify(record));
          }
        } else if (!overflow && source === "agent") {
          const record = vmRecord(pending);
          if (record) this.component(record);
        } else if (!overflow && source === "owner" && pending.trim() === "Invalid Owner key") {
          this.write(source, "Invalid Owner key");
        }
        pending = "";
        overflow = false;
        start = end + 1;
      }
    });
  }
}
