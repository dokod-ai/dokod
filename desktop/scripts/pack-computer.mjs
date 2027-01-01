import { copyFile, mkdir, readFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { agentVMLayers } from "./agent-vm-layers.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));

// The Computer archive and the VM image stay compressed in the app. The daemon
// unpacks them into the user's Library on first launch and after an update.
export async function packComputer(contents) {
  const built = join(root, "dist/computer");
  const image = join(root, "dist/agent-vm");
  const { computer } = JSON.parse(await readFile(join(built, "components.json"), "utf8"));
  await mkdir(join(contents, "Helpers"), { recursive: true });
  await mkdir(join(contents, "Resources/agent-vm"), { recursive: true });
  for (const [source, target] of [
    [join(built, "dokod-daemon"), "Helpers/dokod-daemon"],
    [join(built, "dokod-proxy"), "Helpers/dokod-proxy"],
    [join(built, "components.json"), "Resources/components.json"],
    [join(built, basename(computer.url)), "Resources/computer.tar.xz"],
    ...(await agentVMLayers(image)).map(file => [join(image, file), "Resources/agent-vm/" + file]),
  ]) {
    await copyFile(source, join(contents, target));
  }
}
