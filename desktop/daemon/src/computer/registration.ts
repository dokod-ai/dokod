import { readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { setEnabled } from "../account.ts";
import { isMissing } from "../private-files.ts";
import type { ComputerNode } from "./entry.ts";

export const nodeFile = (directory: string) => join(directory, "node.json");

export async function computerNode(directory: string): Promise<ComputerNode | undefined> {
  let raw: string;
  try {
    raw = await readFile(nodeFile(directory), "utf8");
  } catch (error) {
    if (isMissing(error)) return;
    throw error;
  }
  // JSON syntax diagnostics may include part of the node credential.
  let node;
  try { node = JSON.parse(raw); }
  catch { throw new Error("Invalid Computer registration"); }
  if (typeof node?.path !== "string" || !node.path.startsWith("/") ||
      typeof node.credential !== "string" || !node.credential || !node.configuration)
    throw new Error("Invalid Computer registration");
  return node.configuration.computerId ? node : undefined;
}

export function forgetComputerNode(directory: string) {
  return rm(nodeFile(directory), { force: true });
}

// Caller has confirmed deletion and stopped the Agent Host. Forget the
// binding last so interrupted cleanup can be retried without touching mounts.
export async function clearDeletedComputer(directory: string, { keepEnabled = false } = {}) {
  await rm(join(directory, "agent", "data.img"), { force: true });
  await rm(join(directory, "owner.key"), { force: true });
  if (!keepEnabled) await setEnabled(directory, false);
  await forgetComputerNode(directory);
}
