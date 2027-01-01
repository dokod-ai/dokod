import type { WorkspaceChange, WorkspaceChangeKind, WorkspaceGitSummary } from "@dokod/sdk";

export interface LocalGitDiffTarget {
  readonly threadId: string;
  readonly taskTitle: string;
  readonly computerId: string;
  readonly workspaceLabel: string;
  readonly workspaceLocation: "cloud" | "local";
  readonly computerKind?: string;
  readonly cwd: string;
  readonly repoRoot?: string;
  readonly branch?: string;
  readonly baseRef?: string;
  readonly additions: number;
  readonly deletions: number;
  readonly files: number;
  readonly branchFiles?: number;
  readonly workingTreeFiles?: number;
}

export interface WorkspaceGitDiffCounts {
  readonly files: number;
  readonly additions: number;
  readonly deletions: number;
  readonly branchFiles: number;
  readonly workingTreeFiles: number;
  readonly hasBranch: boolean;
}

export function summarizeWorkspaceGitDiff(summary: WorkspaceGitSummary): WorkspaceGitDiffCounts {
  const branchFiles = summary.branchFiles ?? 0;
  const branchAdditions = summary.branchAdditions ?? 0;
  const branchDeletions = summary.branchDeletions ?? 0;
  const hasBranch = branchFiles > 0 || branchAdditions > 0 || branchDeletions > 0;
  const workingTreeFiles = summary.workingTreeFiles ?? 0;
  const workingTreeAdditions = summary.workingTreeAdditions ?? 0;
  const workingTreeDeletions = summary.workingTreeDeletions ?? 0;
  const hasWorkingTree =
    workingTreeFiles > 0 || workingTreeAdditions > 0 || workingTreeDeletions > 0;

  return {
    files: hasBranch ? branchFiles : hasWorkingTree ? workingTreeFiles : 0,
    additions: hasBranch ? branchAdditions : hasWorkingTree ? workingTreeAdditions : 0,
    deletions: hasBranch ? branchDeletions : hasWorkingTree ? workingTreeDeletions : 0,
    branchFiles,
    workingTreeFiles,
    hasBranch,
  };
}

export function resolveLiveLocalGitDiffTarget(
  target: LocalGitDiffTarget | null,
  liveSummary: WorkspaceGitSummary | undefined,
): LocalGitDiffTarget | null {
  if (!target || !liveSummary) return target;
  const counts = summarizeWorkspaceGitDiff(liveSummary);

  return {
    ...target,
    repoRoot: liveSummary.repoRoot?.trim() || target.repoRoot,
    branch: liveSummary.branch?.trim() || target.branch,
    baseRef: liveSummary.baseRef?.trim() || (counts.hasBranch ? target.baseRef : undefined),
    files: counts.files,
    additions: counts.additions,
    deletions: counts.deletions,
    branchFiles: counts.branchFiles,
    workingTreeFiles: counts.workingTreeFiles,
  };
}

export interface LocalGitFileEntry {
  readonly absolutePath: string;
  readonly relativePath: string;
  readonly previousRelativePath?: string;
  readonly change: WorkspaceChangeKind;
}

export type LocalGitFileNode =
  | {
      readonly kind: "directory";
      readonly label: string;
      readonly path: string;
      readonly children: readonly LocalGitFileNode[];
    }
  | {
      readonly kind: "file";
      readonly label: string;
      readonly path: string;
      readonly file: LocalGitFileEntry;
    };

export type LocalGitDiffFileStatusCode = "A" | "M" | "D" | "R" | "U" | "!";

export function localGitChangeStatusCode(change: WorkspaceChangeKind): LocalGitDiffFileStatusCode {
  switch (change) {
    case "added":
      return "A";
    case "deleted":
      return "D";
    case "renamed":
      return "R";
    case "untracked":
      return "U";
    case "conflicted":
      return "!";
    default:
      return "M";
  }
}

export function toRepoRelativePath(root: string, absolutePath: string): string {
  const cleanRoot = root.replace(/\/+$/, "");
  if (cleanRoot && absolutePath.startsWith(`${cleanRoot}/`)) {
    return absolutePath.slice(cleanRoot.length + 1);
  }
  return absolutePath.replace(/^\/+/, "");
}

interface TreeDir {
  readonly directories: Map<string, TreeDir>;
  readonly files: LocalGitFileEntry[];
}

function createTreeDir(): TreeDir {
  return { directories: new Map(), files: [] };
}

function buildTreeNodes(dir: TreeDir, prefix: string): LocalGitFileNode[] {
  const folders = [...dir.directories.entries()].sort(([a], [b]) => a.localeCompare(b));
  const nodes: LocalGitFileNode[] = folders.map(([name, branch]) => {
    let label = name;
    while (branch.files.length === 0 && branch.directories.size === 1) {
      const child = branch.directories.entries().next().value;
      if (!child) break;
      label += `/${child[0]}`;
      branch = child[1];
    }
    const path = prefix + label;
    return {
      kind: "directory",
      label,
      path,
      children: buildTreeNodes(branch, `${path}/`),
    };
  });
  const files = [...dir.files].sort((a, b) => a.relativePath.localeCompare(b.relativePath));
  for (const file of files) {
    const rel = file.relativePath;
    nodes.push({
      kind: "file",
      label: rel.slice(rel.lastIndexOf("/") + 1),
      path: rel,
      file,
    });
  }
  return nodes;
}

export function buildLocalGitFileTree(
  root: string,
  entries: readonly WorkspaceChange[],
): LocalGitFileNode[] {
  const rootDir = createTreeDir();
  for (const entry of entries) {
    const relativePath = toRepoRelativePath(root, entry.path);
    const previousRelativePath = entry.previousPath
      ? toRepoRelativePath(root, entry.previousPath)
      : undefined;
    const item: LocalGitFileEntry = {
      absolutePath: entry.path,
      relativePath,
      ...(previousRelativePath ? { previousRelativePath } : {}),
      change: entry.change,
    };
    let parent = rootDir;
    const segments = relativePath.split("/").slice(0, -1);
    for (const segment of segments) {
      let child = parent.directories.get(segment);
      if (!child) {
        child = createTreeDir();
        parent.directories.set(segment, child);
      }
      parent = child;
    }
    parent.files.push(item);
  }
  return buildTreeNodes(rootDir, "");
}

export function splitRelativeFilePath(relativePath: string): {
  readonly directory: string;
  readonly fileName: string;
} {
  const slashIndex = relativePath.lastIndexOf("/");
  if (slashIndex < 0) {
    return { directory: "", fileName: relativePath };
  }
  return {
    directory: relativePath.slice(0, slashIndex),
    fileName: relativePath.slice(slashIndex + 1),
  };
}

export function flattenLocalGitFileTree(nodes: readonly LocalGitFileNode[]): LocalGitFileEntry[] {
  const result: LocalGitFileEntry[] = [];
  const visit = (branch: readonly LocalGitFileNode[]) => {
    for (const node of branch) {
      if (node.kind === "file") {
        result.push(node.file);
      } else {
        visit(node.children);
      }
    }
  };
  visit(nodes);
  return result;
}

/**
 * Returns the exact ordered sequence of file entries currently visible in the
 * file list, respecting collapsed directories when rendering tree view.
 */
export function collectVisibleLocalGitFiles(
  nodes: readonly LocalGitFileNode[],
  options: {
    readonly viewMode: "flat" | "tree";
    readonly collapsedDirs: ReadonlySet<string>;
  },
): LocalGitFileEntry[] {
  if (options.viewMode === "flat") {
    return flattenLocalGitFileTree(nodes);
  }
  const result: LocalGitFileEntry[] = [];
  const visit = (branch: readonly LocalGitFileNode[]) => {
    for (const node of branch) {
      if (node.kind === "file") {
        result.push(node.file);
      } else if (!options.collapsedDirs.has(node.path)) {
        visit(node.children);
      }
    }
  };
  visit(nodes);
  return result;
}

export function computeDiffBarSegments(
  additions: number,
  deletions: number,
  totalSlots = 5,
): {
  readonly added: number;
  readonly deleted: number;
  readonly neutral: number;
} {
  const safeAdd = Math.max(0, additions);
  const safeDel = Math.max(0, deletions);
  const total = safeAdd + safeDel;
  if (total === 0 || totalSlots <= 0) {
    return { added: 0, deleted: 0, neutral: Math.max(0, totalSlots) };
  }
  if (safeAdd > 0 && safeDel === 0) {
    return { added: totalSlots, deleted: 0, neutral: 0 };
  }
  if (safeDel > 0 && safeAdd === 0) {
    return { added: 0, deleted: totalSlots, neutral: 0 };
  }
  const rawAdd = Math.round((safeAdd / total) * totalSlots);
  const added = Math.max(1, Math.min(totalSlots - 1, rawAdd));
  const deleted = totalSlots - added;
  return { added, deleted, neutral: 0 };
}

export type ExtractedGitFilePatch =
  | { readonly kind: "patch"; readonly patch: string }
  | { readonly kind: "binary" }
  | { readonly kind: "empty" };

const HUNK_LINE_RE = /^@@ -\d+(?:,\d+)? \+\d+(?:,\d+)? @@/;
const BINARY_MARKER_RE = /^(?:Binary files .+ differ|GIT binary patch)$/m;

/**
 * Strips git diff file headers (`diff --git`, `index`, `---`, `+++`, etc.) so
 * only hunk headers and diff lines are fed into `UnifiedDiff`, while detecting
 * binary diffs cleanly.
 */
export function extractUnifiedGitPatch(rawDiff: string): ExtractedGitFilePatch {
  const trimmed = rawDiff.trim();
  if (!trimmed) return { kind: "empty" };

  const lines = rawDiff.replace(/\r?\n$/, "").split(/\r?\n/);
  const firstHunkIndex = lines.findIndex((line) => HUNK_LINE_RE.test(line));
  if (firstHunkIndex >= 0) {
    return {
      kind: "patch",
      patch: lines.slice(firstHunkIndex).join("\n"),
    };
  }
  if (BINARY_MARKER_RE.test(rawDiff)) {
    return { kind: "binary" };
  }
  return { kind: "empty" };
}
