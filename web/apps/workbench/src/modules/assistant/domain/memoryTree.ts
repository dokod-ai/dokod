import {
  MEMORY_USER_DENOISE_PATH,
  type MemoryEditScope,
  type MemoryFileEntry,
} from "@dokod/sdk";

export const DREAM_OBSERVED_MARKER = "<!-- dokod:dream-observed -->";

/**
 * Memory paths hidden from the Memory Settings UI (e.g. `services/` remain
 * stored and readable by Agents on demand, while `user/denoise.md` lives in
 * Inbox Settings).
 */
export function isHiddenMemoryPath(path: string): boolean {
  return path.startsWith("services/") || path === MEMORY_USER_DENOISE_PATH || path === "user/persona.md";
}

export function memoryEditScopeKey(scope: MemoryEditScope, projectKey = ""): string {
  return scope === "project" ? `project:${projectKey}` : scope;
}

export interface SplitMemorySections {
  readonly ownerContent: string;
  readonly dreamContent: string;
  readonly hasDreamSection: boolean;
}

/**
 * Splits a Markdown memory document around the `<!-- dokod:dream-observed -->`
 * marker so read-only views hide the raw HTML comment while preserving the
 * logical separation between owner settings and dream-observed entries.
 */
export function splitOwnerAndDreamSections(markdown: string): SplitMemorySections {
  const normalized = markdown.replace(/\r\n/g, "\n");
  const lines = normalized.split("\n");
  const markerIdx = lines.findIndex((line) => line.trim() === DREAM_OBSERVED_MARKER);
  if (markerIdx === -1) {
    return {
      ownerContent: normalized.trim(),
      dreamContent: "",
      hasDreamSection: false,
    };
  }
  const ownerContent = lines.slice(0, markerIdx).join("\n").trim();
  const dreamContent = lines.slice(markerIdx + 1).join("\n").trim();
  return {
    ownerContent,
    dreamContent,
    hasDreamSection: dreamContent.length > 0,
  };
}

export function extractProjectKeyFromMemoryPath(path: string): string | null {
  if (!path.startsWith("projects/")) return null;
  const rest = path.slice("projects/".length);
  const slash = rest.indexOf("/");
  if (slash <= 0) return null;
  return rest.slice(0, slash);
}

export function formatProjectKeyDisplayName(projectKey: string): string {
  return formatFlatProjectKey(projectKey) ?? projectKey;
}

const FLAT_REPO_KEY_RE = /^([a-z0-9-]+(?:\.[a-z0-9-]+)*?\.[a-z0-9]+)-(.+)$/;

function formatFlatProjectKey(projectKey: string): string | null {
  if (projectKey.startsWith("local-")) {
    const afterLocal = projectKey.slice("local-".length);
    const dash = afterLocal.indexOf("-");
    if (dash > 0 && dash < afterLocal.length - 1) {
      return afterLocal.slice(dash + 1);
    }
    return afterLocal || projectKey;
  }
  const match = FLAT_REPO_KEY_RE.exec(projectKey);
  if (match?.[2]) {
    return match[2];
  }
  return null;
}

export interface ProjectMemoryGroup {
  readonly projectKey: string;
  readonly title: string;
  readonly files: readonly MemoryFileEntry[];
}

export function groupProjectMemoryFiles(
  files: readonly MemoryFileEntry[],
): readonly ProjectMemoryGroup[] {
  const byKey = new Map<string, MemoryFileEntry[]>();
  for (const file of files) {
    const key = extractProjectKeyFromMemoryPath(file.path);
    if (!key) continue;
    const list = byKey.get(key) ?? [];
    list.push(file);
    byKey.set(key, list);
  }
  const groups: ProjectMemoryGroup[] = [];
  for (const [projectKey, entries] of byKey.entries()) {
    entries.sort((a, b) => {
      const aIsRoot = a.path.endsWith("/PROJECT.md");
      const bIsRoot = b.path.endsWith("/PROJECT.md");
      if (aIsRoot !== bIsRoot) return aIsRoot ? -1 : 1;
      return a.path.localeCompare(b.path);
    });
    groups.push({
      projectKey,
      title: formatProjectKeyDisplayName(projectKey),
      files: entries,
    });
  }
  groups.sort((a, b) => a.title.localeCompare(b.title));
  return groups;
}
