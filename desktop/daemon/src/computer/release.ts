import { readFile } from "node:fs/promises";

/** One entry of dokod.app/Contents/Resources/components.json. */
export type ComponentRelease = { version: string; url: string; sha256: string; archiveBytes?: number; imageBytes?: number };

export async function readComponentRelease(manifest: string): Promise<ComponentRelease> {
  const value = JSON.parse(await readFile(manifest, "utf8")).computer as ComponentRelease;
  if (!/^\d+\.\d+\.\d+(-preview\.\d+\.\d+)?$/.test(value?.version ?? "") || !value.url?.startsWith("https://") || !/^[0-9a-f]{64}$/.test(value.sha256 ?? ""))
    throw new Error("dokod.app carries an invalid local component manifest");
  return value;
}
