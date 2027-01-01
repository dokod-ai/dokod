// List the files of an Agent VM image, manifest last. The manifest names each layer's compression.
// Usage: node scripts/agent-vm-layers.mjs <image directory>
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

export async function agentVMLayers(directory) {
  const manifest = JSON.parse(await readFile(join(directory, "manifest.json"), "utf8"));
  const layers = [];
  for (const [key, name] of [["kernel", "vmlinuz"], ["initrd", "initrd"], ["root", "root.img"]]) {
    if (manifest[key + "_xz_sha256"]) layers.push(name + ".xz");
    else if (manifest[key + "_zstd_sha256"]) layers.push(name + ".zst");
    else if (key !== "initrd" || manifest.initrd_sha256) throw new Error(`Agent VM manifest has no ${key} layer`);
  }
  return [...layers, "manifest.json"];
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  console.log((await agentVMLayers(process.argv[2])).join("\n"));
}
