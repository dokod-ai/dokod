import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { ControlError } from "../control-contract.ts";

const run = promisify(execFile);

export type DiskAccess = { fullDiskAccess: "granted" | "denied" };

// Probe with the installed Computer's identity, even when Desktop is the caller.
export async function checkDiskAccess(access: string, signal: AbortSignal): Promise<DiskAccess> {
  try {
    const { stdout } = await run(access, ["check"], { timeout: 20_000, signal });
    const answer = stdout.trim();
    if (answer === "granted" || answer === "denied") return { fullDiskAccess: answer };
  } catch {
    signal.throwIfAborted();
  }
  throw new ControlError("INTERNAL", "Could not check Full Disk Access for dokod Computer");
}
