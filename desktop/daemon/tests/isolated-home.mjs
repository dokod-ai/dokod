// Use a private HOME so tests never touch the installed app or its data.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// macOS limits Unix socket paths to 104 bytes, including the daemon path under HOME.
const home = mkdtempSync(join(process.platform === "darwin" ? "/tmp" : tmpdir(), "dokod-daemon-test-home-"));
process.env.HOME = home;
process.on("exit", () => rmSync(home, { recursive: true, force: true }));
