import {
  appendFileSync,
  existsSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync
} from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ARTIFACT_FILE_PATTERN = /^([0-9a-f]+)(?:\.tar\.zst|-meta\.json|-manifest\.json)$/iu;
const BYTES_PER_MIB = 1024 * 1024;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

export function collectRunSummary(runsDir) {
  const activeHashes = new Set();
  let runCount = 0;
  let hasMiss = false;

  if (!existsSync(runsDir)) {
    return { activeHashes, runCount, hasMiss };
  }

  for (const entry of readdirSync(runsDir, { withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith(".json")) {
      continue;
    }
    const raw = readFileSync(resolve(runsDir, entry.name), "utf8");
    const summary = JSON.parse(raw);
    if (!Array.isArray(summary?.tasks)) {
      continue;
    }
    runCount += 1;
    for (const task of summary.tasks) {
      if (typeof task?.hash === "string" && task.hash.length > 0) {
        activeHashes.add(task.hash.toLowerCase());
      }
      if (task?.cache?.status === "MISS") {
        hasMiss = true;
      }
    }
  }

  return { activeHashes, runCount, hasMiss };
}

export function pruneTurboCache({ cacheDir, runsDir }) {
  const { activeHashes, runCount, hasMiss } = collectRunSummary(runsDir);
  if (runCount === 0 || activeHashes.size === 0) {
    return {
      runCount,
      activeHashes: activeHashes.size,
      removedFiles: 0,
      shouldSave: false
    };
  }

  let removedFiles = 0;
  if (existsSync(cacheDir)) {
    for (const entry of readdirSync(cacheDir, { withFileTypes: true })) {
      if (!entry.isFile()) {
        continue;
      }
      const match = ARTIFACT_FILE_PATTERN.exec(entry.name);
      if (!match) {
        continue;
      }
      const hash = match[1].toLowerCase();
      if (!activeHashes.has(hash)) {
        rmSync(resolve(cacheDir, entry.name), { force: true });
        removedFiles += 1;
      }
    }
  }

  return {
    runCount,
    activeHashes: activeHashes.size,
    removedFiles,
    shouldSave: hasMiss
  };
}

export function pruneLocalTurboCache({
  cacheDir,
  maxBytes,
  maxAgeMs,
  nowMs = Date.now()
}) {
  if (!cacheDir || !existsSync(cacheDir)) {
    return {
      totalHashes: 0,
      keptHashes: 0,
      removedHashes: 0,
      removedFiles: 0,
      keptBytes: 0,
      removedBytes: 0
    };
  }

  const groups = new Map();
  for (const entry of readdirSync(cacheDir, { withFileTypes: true })) {
    if (!entry.isFile()) {
      continue;
    }
    const match = ARTIFACT_FILE_PATTERN.exec(entry.name);
    if (!match) {
      continue;
    }
    const filePath = resolve(cacheDir, entry.name);
    let stat;
    try {
      stat = statSync(filePath);
    } catch (error) {
      if (error?.code === "ENOENT") {
        continue;
      }
      throw error;
    }
    const hash = match[1].toLowerCase();
    const lastUsedMs = Math.max(stat.mtimeMs, stat.atimeMs || 0);
    const group = groups.get(hash) ?? {
      hash,
      files: [],
      bytes: 0,
      lastUsedMs: 0
    };
    group.files.push(filePath);
    group.bytes += stat.size;
    if (lastUsedMs > group.lastUsedMs) {
      group.lastUsedMs = lastUsedMs;
    }
    groups.set(hash, group);
  }

  const totalHashes = groups.size;
  let removedHashes = 0;
  let removedFiles = 0;
  let removedBytes = 0;
  const remaining = [];

  const evict = (group) => {
    for (const filePath of group.files) {
      rmSync(filePath, { force: true });
    }
    removedHashes += 1;
    removedFiles += group.files.length;
    removedBytes += group.bytes;
  };

  const enforceAge = Number.isFinite(maxAgeMs) && maxAgeMs >= 0;
  for (const group of groups.values()) {
    if (enforceAge && nowMs - group.lastUsedMs > maxAgeMs) {
      evict(group);
    } else {
      remaining.push(group);
    }
  }

  let keptBytes = remaining.reduce((sum, group) => sum + group.bytes, 0);
  const enforceBytes = Number.isFinite(maxBytes) && maxBytes >= 0;
  if (enforceBytes && keptBytes > maxBytes) {
    remaining.sort(
      (a, b) => a.lastUsedMs - b.lastUsedMs || a.hash.localeCompare(b.hash)
    );
    let idx = 0;
    while (idx < remaining.length && keptBytes > maxBytes) {
      const group = remaining[idx];
      evict(group);
      keptBytes -= group.bytes;
      idx += 1;
    }
    remaining.splice(0, idx);
  }

  return {
    totalHashes,
    keptHashes: remaining.length,
    removedHashes,
    removedFiles,
    keptBytes,
    removedBytes
  };
}

function parseNonNegativeNumber(flag, raw) {
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0) {
    throw new Error(`Invalid ${flag} value: ${raw}`);
  }
  return value;
}

function parseArgs(argv) {
  const options = {
    cacheDir: ".turbo/cache",
    runsDir: ".turbo/runs",
    githubOutput: process.env.GITHUB_OUTPUT || "",
    maxBytes: undefined,
    maxAgeMs: undefined,
    verbose: false
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--cache-dir" && i + 1 < argv.length) {
      options.cacheDir = argv[++i];
    } else if (arg === "--runs-dir" && i + 1 < argv.length) {
      options.runsDir = argv[++i];
    } else if (arg === "--github-output" && i + 1 < argv.length) {
      options.githubOutput = argv[++i];
    } else if (arg === "--max-bytes" && i + 1 < argv.length) {
      options.maxBytes = Math.floor(parseNonNegativeNumber(arg, argv[++i]));
    } else if (arg === "--max-mb" && i + 1 < argv.length) {
      options.maxBytes = Math.floor(
        parseNonNegativeNumber(arg, argv[++i]) * BYTES_PER_MIB
      );
    } else if (arg === "--max-age-days" && i + 1 < argv.length) {
      options.maxAgeMs = parseNonNegativeNumber(arg, argv[++i]) * MS_PER_DAY;
    } else if (arg === "--verbose") {
      options.verbose = true;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  return options;
}

function main() {
  const { cacheDir, runsDir, githubOutput, maxBytes, maxAgeMs, verbose } =
    parseArgs(process.argv.slice(2));

  if (maxBytes !== undefined || maxAgeMs !== undefined) {
    const result = pruneLocalTurboCache({
      cacheDir: resolve(cacheDir),
      maxBytes,
      maxAgeMs
    });
    if (result.removedFiles > 0 || verbose) {
      const keptMb = (result.keptBytes / BYTES_PER_MIB).toFixed(1);
      const removedMb = (result.removedBytes / BYTES_PER_MIB).toFixed(1);
      console.log(
        `[turbo-cache] mode=local kept_hashes=${result.keptHashes} removed_hashes=${result.removedHashes} removed_files=${result.removedFiles} kept_mb=${keptMb} removed_mb=${removedMb}`
      );
    }
    return;
  }

  const result = pruneTurboCache({
    cacheDir: resolve(cacheDir),
    runsDir: resolve(runsDir)
  });

  if (githubOutput) {
    const lines = [
      `should_save=${result.shouldSave ? "true" : "false"}`,
      `active_hashes=${result.activeHashes}`,
      `removed_files=${result.removedFiles}`
    ];
    appendFileSync(githubOutput, `${lines.join("\n")}\n`, "utf8");
  }

  console.log(
    `[turbo-cache] runs=${result.runCount} active_hashes=${result.activeHashes} removed_files=${result.removedFiles} should_save=${result.shouldSave}`
  );
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
