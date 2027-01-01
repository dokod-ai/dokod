import { createHash } from "node:crypto";
import { appendFile, readFile, readdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { load } from "js-yaml";
import semver from "semver";

export const cdn = "https://dokod.ai/desktop";
export const computerUrl = (version, base = cdn, type = "tar.xz") =>
  `${base}/components/computer/v${version}/dokod-computer-${version}-mac-arm64.${type}`;

// Component identity includes its independently compressed VM image.
export async function computerInputs(root = ".") {
  const files = [
    "build/icon.icns", "native/Package.swift", "native/scripts/component.mjs", "native/scripts/sign.mjs",
    "dist/cloud/native-gateway.tar.gz", "dist/cloud/tunnel-native-darwin-arm64.tar.gz",
    "native/licenses/agent-desktop.LICENSE",
    "dist/cloud/bin/dokod-workspace-service",
  ];
  for (const file of await readdir(join(root, "agent-host"))) {
    if ((file.endsWith(".go") && !file.endsWith("_test.go")) || ["go.mod", "go.sum", "virtualization.entitlements"].includes(file)) {
      files.push(join("agent-host", file));
    }
  }
  const dir = "native/Sources/dokod-access";
  for (const file of await readdir(join(root, dir), { recursive: true })) {
    if (file.endsWith(".swift")) files.push(join(dir, file));
  }
  const browserDir = "native/dokod-browser";
  for (const file of await readdir(join(root, browserDir), { recursive: true })) {
    if ((file.endsWith(".go") && !file.endsWith("_test.go")) || ["go.mod", "go.sum"].includes(file)) {
      files.push(join(browserDir, file));
    }
  }
  const { agentDesktop, agentVM } = JSON.parse(await readFile(join(root, "workspace-release.json"), "utf8"));
  const hash = createHash("sha256");
  hash.update(`agent-vm\0${agentVM.version}\0${agentVM.sha256}\n`);
  hash.update(`agent-desktop\0${agentDesktop.version}\0${agentDesktop.sha256}\n`);
  for (const file of files.sort()) {
    const digest = createHash("sha256").update(await readFile(join(root, file))).digest("hex");
    hash.update(file + "\0" + digest + "\n");
  }
  return hash.digest("hex");
}

function stableVersion(version) {
  if (!/^\d+\.\d+\.\d+$/.test(version) || !semver.valid(version)) {
    throw new Error(`Expected a stable X.Y.Z version, got ${version}`);
  }
  return version;
}

export function planRelease({ current, computer, inputsSha256, channel, version = "", run }) {
  if (!["stable", "preview"].includes(channel)) throw new Error("Choose stable or preview");
  if (channel === "preview" && !/^\d+\.\d+$/.test(run)) throw new Error("Missing preview run and attempt");
  stableVersion(current);
  if (computer) stableVersion(computer.version);
  const next = version ? stableVersion(version.trim()) : semver.inc(current, "patch");
  if (!semver.gt(next, current)) throw new Error(`Desktop version must be newer than ${current}`);
  const suffix = channel === "preview" ? `-preview.${run}` : "";
  if (computer && !/^[0-9a-f]{64}$/.test(computer.inputsSha256 ?? "")) throw new Error("Invalid Computer input digest");
  const reuse = computer && computer.inputsSha256 === inputsSha256;
  const nextComputer = computer ? semver.inc(computer.version, "patch") : "0.0.1";
  return {
    channel, current, version: next + suffix, inputsSha256,
    computerVersion: reuse ? computer.version : nextComputer + suffix,
    reuseSha256: reuse ? computer.sha256 : undefined,
    ...(reuse && computer.url ? { reuseUrl: computer.url } : {}),
  };
}

async function readPublished(path) {
  const base = (process.env.DOKOD_DESKTOP_RELEASE_CDN || cdn).replace(/\/+$/, "");
  const response = await fetch(base + path, { signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error(`Cannot read ${path}: HTTP ${response.status}`);
  return response.text();
}

export async function resolveRelease(options, read = readPublished) {
  const current = stableVersion(load(await read("/stable/latest-mac.yml")).version);
  const manifest = JSON.parse(await read(`/v${current}/components.json`));
  // The first Computer release has no previous Computer archive to reuse.
  if (!("computer" in manifest) && /^[0-9a-f]{64}$/.test(manifest.workspace?.sha256 ?? "")) {
    stableVersion(manifest.workspace.version);
    return planRelease({ ...options, current, computer: undefined });
  }
  const { computer } = manifest;
  // Computer releases up to 0.0.6 were ZIP archives.
  const allowedUrls = computer
    ? ["tar.xz", "zip"].map(type => computerUrl(computer.version, cdn, type))
    : [];
  if (!computer || !allowedUrls.includes(computer.url) || !/^[0-9a-f]{64}$/.test(computer.sha256)) {
    throw new Error("Unexpected published computer archive");
  }
  return planRelease({ ...options, current, computer });
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const env = process.env;
  const plan = await resolveRelease({
    channel: env.RELEASE_CHANNEL, version: env.RELEASE_VERSION,
    run: `${env.GITHUB_RUN_NUMBER}.${env.GITHUB_RUN_ATTEMPT}`,
    inputsSha256: await computerInputs(),
  });
  const summary = `Desktop ${plan.version} · Computer ${plan.computerVersion} (${plan.reuseSha256 ? "reuse" : "build"})`;
  console.log(summary);
  await writeFile("dist/release-plan.json", JSON.stringify(plan, null, 2) + "\n");
  if (env.GITHUB_OUTPUT) await appendFile(env.GITHUB_OUTPUT, `version=${plan.version}\ncomputer=${plan.computerVersion}\ncurrent=${plan.current}\nreuse=${Boolean(plan.reuseSha256)}\n`);
  if (env.GITHUB_STEP_SUMMARY) await appendFile(env.GITHUB_STEP_SUMMARY, summary + "\n");
}
