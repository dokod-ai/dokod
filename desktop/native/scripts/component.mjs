import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmod, copyFile, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { signedBy, teamId } from "../../daemon/src/computer/app.ts";
import { identity, plist, run, sign } from "./sign.mjs";

const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const json = async path => JSON.parse(await readFile(path, "utf8"));
function notarize(zip) {
  const { APPLE_API_KEY, APPLE_API_KEY_ID, APPLE_API_ISSUER } = process.env;
  const result = JSON.parse(run("/usr/bin/xcrun", ["notarytool", "submit", zip, "--key", APPLE_API_KEY,
    "--key-id", APPLE_API_KEY_ID, "--issuer", APPLE_API_ISSUER, "--wait", "--timeout", "30m",
    "--output-format", "json"]));
  if (result.status !== "Accepted") throw new Error("Computer notarization failed: " + JSON.stringify(result));
}

async function zip(source, target) {
  await rm(target, { force: true });
  run("/usr/bin/ditto", ["-c", "-k", source, target]);
}

export async function buildComputer({ archive, version, repo, mac, work }) {
  // CFBundleVersion only grows, so the later client releases keep counting upward.
  const [major, minor, patch] = version.split("-")[0].split(".").map(Number);
  const bundleVersion = String(major * 1_000_000 + minor * 1_000 + patch);
  const appInfo = (identifier, executable) => plist({
    CFBundleIdentifier: identifier, CFBundleExecutable: executable, CFBundleName: "dokod Computer", CFBundleDisplayName: "dokod Computer", CFBundleIconFile: "icon.icns",
    CFBundlePackageType: "APPL", CFBundleShortVersionString: version.split("-")[0], CFBundleVersion: bundleVersion,
    LSMinimumSystemVersion: "14.0", LSUIElement: true,
  });

  const tunnel = execFileSync("tar", ["-xzOf", join(repo, "tunnel-native-darwin-arm64.tar.gz"),
    "darwin-arm64/tunnel-native"], { maxBuffer: 64 * 1024 * 1024 });
  const gateway = execFileSync("tar", ["-xzOf", join(repo, "native-gateway.tar.gz"), "tsh-command-gateway"],
    { maxBuffer: 64 * 1024 * 1024 });
  run("swift", ["build", "-c", "release", "--arch", "arm64", "--package-path", mac], { stdio: "inherit" });

  // Privacy settings identify the signed Computer bundle that runs file operations.
  const component = join(work, "computer");
  const app = join(component, "dokod Computer.app");
  await mkdir(join(app, "Contents/MacOS"), { recursive: true });
  await mkdir(join(app, "Contents/Resources"));
  await copyFile(join(mac, "../build/icon.icns"), join(app, "Contents/Resources/icon.icns"));
  await writeFile(join(app, "Contents/Info.plist"), appInfo("ai.dokod.mac.computer", "dokod-gateway"));
  await writeFile(join(app, "Contents/MacOS/dokod-gateway"), gateway, { mode: 0o755 });
  await copyFile(join(mac, ".build/release/dokod-access"), join(app, "Contents/MacOS/dokod-access"));
  const service = join(app, "Contents/MacOS/dokod-workspace-service");
  await copyFile(join(repo, "bin/dokod-workspace-service"), service);
  const host = join(app, "Contents/MacOS/dokod-agent-host");
  run("go", ["build", "-trimpath", "-ldflags=-s -w", "-o", host, "."], {
    cwd: join(mac, "../agent-host"), env: { ...process.env, GOARCH: "arm64", CGO_ENABLED: "1" },
  });
  sign(host, { identifier: "ai.dokod.mac.agent-host", entitlements: join(mac, "../agent-host/virtualization.entitlements") });
  sign(service, { identifier: "ai.dokod.mac.computer" });
  await writeFile(join(component, "tunnel-native"), tunnel, { mode: 0o755 });
  await installAgentDesktop(mac, work, join(component, "desktop"));
  const browserCli = join(component, "desktop/dokod-browser");
  run("go", ["build", "-trimpath", "-ldflags=-s -w", "-o", browserCli, "."], {
    cwd: join(mac, "dokod-browser"),
    env: { ...process.env, GOOS: "darwin", GOARCH: "arm64", CGO_ENABLED: "0" },
  });
  await chmod(browserCli, 0o755);
  sign(join(component, "tunnel-native"), { identifier: "ai.dokod.mac.tunnel" });
  sign(join(component, "desktop/agent-desktop"), { identifier: "ai.dokod.mac.agent-desktop" });
  sign(join(component, "desktop/agent-desktop-macos-helper"), { identifier: "ai.dokod.mac.agent-desktop-helper" });
  sign(browserCli, { identifier: "ai.dokod.mac.browser" });
  sign(join(app, "Contents/MacOS/dokod-access"), { identifier: "ai.dokod.mac.computer" });
  sign(app);
  if (identity !== "-") {
    await zip(component, join(work, "computer-submit.zip"));
    notarize(join(work, "computer-submit.zip"));
    // Only the bundle can carry a ticket; the bare executables are checked online.
    run("/usr/bin/xcrun", ["stapler", "staple", app]);
  }
  run("/usr/bin/codesign", ["--verify", "--deep", "--strict", app]);
  if (identity !== "-") {
    if (!teamId) throw new Error("DOKOD_APPLE_TEAM_ID is required when signing with a Developer ID identity");
    run("/usr/bin/codesign", ["--verify", "--strict", "-R=" + signedBy("ai.dokod.mac.computer"), app]);
  }
  // LZMA halves the download. The daemon unpacks it with the same system tar.
  await rm(archive, { force: true });
  run("/usr/bin/tar", ["-cJf", archive, "--no-mac-metadata", "--options", "xz:compression-level=9", "-C", component, "."]);
}

async function installAgentDesktop(mac, work, destination) {
  const { agentDesktop: { version, sha256 } } = await json(join(mac, "../workspace-release.json"));
  const file = `agent-desktop-${version}-aarch64-apple-darwin.tar.gz`;
  const archive = join(work, file);
  run("curl", ["--disable", "-fsSL", "--proto", "=https", "--proto-redir", "=https", "--max-time", "240",
    "-o", archive, `https://github.com/vercel-labs/agent-desktop/releases/download/${version}/${file}`]);
  if (hash(await readFile(archive)) !== sha256) throw new Error(`agent-desktop checksum mismatch for ${file}`);

  await mkdir(destination, { recursive: true });
  run("tar", ["-xzf", archive, "-C", destination, "--no-same-owner", "--no-same-permissions",
    "agent-desktop", "agent-desktop-macos-helper"]);
  await copyFile(join(mac, "licenses/agent-desktop.LICENSE"), join(destination, "agent-desktop.LICENSE"));
  await chmod(join(destination, "agent-desktop"), 0o755);
  await chmod(join(destination, "agent-desktop-macos-helper"), 0o755);
  await chmod(join(destination, "agent-desktop.LICENSE"), 0o644);
}
