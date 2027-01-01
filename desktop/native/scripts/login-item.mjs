import { execFileSync } from "node:child_process";
import { access, mkdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));

// N-API is stable across Node and Electron, so the addon is compiled against
// this Node's headers and loaded by the packaged app.
export function nodeApiHeaders(execPath = process.execPath) {
  return join(dirname(execPath), "../include/node");
}

export function buildLoginItem({
  out,
  headers = nodeApiHeaders(),
  source = join(root, "native/login-item.m"),
  compile = (file, args) => execFileSync(file, args, { stdio: "inherit" }),
} = {}) {
  if (!out) throw new Error("Missing login item addon output");
  const header = join(headers, "node_api.h");
  return access(header).catch(() => {
    throw new Error(`Node API headers not found at ${header}`);
  }).then(() => mkdir(dirname(out), { recursive: true })).then(() => {
    compile("/usr/bin/clang", [
      "-fobjc-arc", "-bundle", "-undefined", "dynamic_lookup",
      "-mmacosx-version-min=14.0",
      "-framework", "Foundation", "-framework", "ServiceManagement",
      "-I", headers,
      source, "-o", out,
    ]);
    return out;
  });
}
