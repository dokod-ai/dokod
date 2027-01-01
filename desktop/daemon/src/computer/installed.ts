// Shared with the Desktop permission window. Reading paths needs no
// installer, network transport or running daemon.
import { readdir } from "node:fs/promises";
import { join } from "node:path";

/** Installed executables in one signed Computer release. */
export type ComputerComponent = {
  version: string;
  bundle: string;
  workspace: string;
  agent: string;
  gateway: string;
  tools: string;
  tunnel: string;
  access: string;
};

export const computerLayout = (directory: string, version: string): ComputerComponent => ({
  version,
  agent: join(directory, "dokod Computer.app", "Contents", "MacOS", "dokod-agent-host"),
  gateway: join(directory, "dokod Computer.app", "Contents", "MacOS", "dokod-gateway"),
  tools: join(directory, "desktop"),
  tunnel: join(directory, "tunnel-native"),
  bundle: join(directory, "dokod Computer.app"),
  workspace: join(directory, "dokod Computer.app", "Contents", "MacOS", "dokod-workspace-service"),
  access: join(directory, "dokod Computer.app", "Contents", "MacOS", "dokod-access"),
});

export const releasesDirectory = (root: string) => join(root, "components", "computer");

export async function installedVersions(root: string) {
  try {
    return (await readdir(releasesDirectory(root), { withFileTypes: true }))
      .filter(entry => entry.isDirectory() && /^\d+\.\d+\.\d+(-preview\.\d+\.\d+)?$/.test(entry.name))
      .map(entry => entry.name);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
}

export async function installedComputer(root: string, version: string) {
  if (!(await installedVersions(root)).includes(version)) return undefined;
  return computerLayout(join(releasesDirectory(root), version), version);
}
