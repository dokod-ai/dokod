import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildLocalGitFileTree,
  collectVisibleLocalGitFiles,
  computeDiffBarSegments,
  extractUnifiedGitPatch,
  flattenLocalGitFileTree,
  resolveLiveLocalGitDiffTarget,
  splitRelativeFilePath,
  type LocalGitDiffTarget,
} from "./local-git-diff.ts";
import {
  countPatchLineChanges,
  parsePullRequestPatch,
  snapRangeToCodePointBoundaries,
} from "./pull-request-files.ts";

function hasLoneSurrogate(text: string): boolean {
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = text.charCodeAt(i + 1);
      if (!(next >= 0xdc00 && next <= 0xdfff)) return true;
      i += 1;
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      return true;
    }
  }
  return false;
}

describe("resolveLiveLocalGitDiffTarget", () => {
  const target: LocalGitDiffTarget = {
    threadId: "thread-1",
    taskTitle: "Fix a test",
    computerId: "computer-1",
    workspaceLabel: "Development",
    workspaceLocation: "local",
    cwd: "/workspace/repo",
    repoRoot: "/workspace/repo",
    branch: "dokod/test",
    baseRef: "origin/main",
    files: 90,
    additions: 600,
    deletions: 100,
    branchFiles: 90,
    workingTreeFiles: 0,
  };

  it("updates the saved target with live branch stats and repository labels", () => {
    const live = {
      repoRoot: " /workspace/repo/nested ",
      branch: " dokod/new ",
      baseRef: " origin/develop ",
      branchFiles: 4,
      branchAdditions: 20,
      branchDeletions: 3,
      workingTreeFiles: 1,
      workingTreeAdditions: 2,
      workingTreeDeletions: 1,
    };
    assert.deepEqual(resolveLiveLocalGitDiffTarget(target, live), {
      ...target,
      repoRoot: "/workspace/repo/nested",
      branch: "dokod/new",
      baseRef: "origin/develop",
      files: 4,
      additions: 20,
      deletions: 3,
      branchFiles: 4,
      workingTreeFiles: 1,
    });
  });

  it("shows working tree stats and clears a stale base when only uncommitted changes remain", () => {
    assert.deepEqual(resolveLiveLocalGitDiffTarget(target, {
      branch: " ",
      workingTreeFiles: 1,
      workingTreeAdditions: 2,
      workingTreeDeletions: 1,
    }), {
      ...target,
      baseRef: undefined,
      files: 1,
      additions: 2,
      deletions: 1,
      branchFiles: 0,
      workingTreeFiles: 1,
    });
  });

  it("clears stale stats when the live summary is clean", () => {
    assert.deepEqual(resolveLiveLocalGitDiffTarget(target, {}), {
      ...target,
      baseRef: undefined,
      files: 0,
      additions: 0,
      deletions: 0,
      branchFiles: 0,
      workingTreeFiles: 0,
    });
  });

  it("preserves the target while a live summary is unavailable", () => {
    assert.equal(resolveLiveLocalGitDiffTarget(target, undefined), target);
    assert.equal(resolveLiveLocalGitDiffTarget(null, {}), null);
  });
});

describe("local-git-diff domain helpers", () => {
  it("splits relative paths into directory and filename cleanly", () => {
    assert.deepEqual(splitRelativeFilePath("README.md"), {
      directory: "",
      fileName: "README.md",
    });
    assert.deepEqual(
      splitRelativeFilePath("web/apps/workbench/src/LocalGitDiffDrawer.tsx"),
      {
        directory: "web/apps/workbench/src",
        fileName: "LocalGitDiffDrawer.tsx",
      },
    );
  });

  it("flattens file tree in deterministic depth-first order matching tree view", () => {
    const tree = buildLocalGitFileTree("/workspace/cloud", [
      { path: "/workspace/cloud/web/z.ts", previousPath: "", change: "modified" },
      { path: "/workspace/cloud/docs/a.md", previousPath: "", change: "added" },
      { path: "/workspace/cloud/web/a.ts", previousPath: "", change: "deleted" },
      { path: "/workspace/cloud/README.md", previousPath: "", change: "modified" },
    ]);
    const flattened = flattenLocalGitFileTree(tree);
    assert.deepEqual(
      flattened.map((item) => item.relativePath),
      ["docs/a.md", "web/a.ts", "web/z.ts", "README.md"],
    );
  });

  it("collects only visible navigable files when tree directories are collapsed, and reveals all when expanded or flat", () => {
    const tree = buildLocalGitFileTree("/workspace/cloud", [
      { path: "/workspace/cloud/docs/a.md", previousPath: "", change: "added" },
      { path: "/workspace/cloud/web/domain/p.ts", previousPath: "", change: "modified" },
      { path: "/workspace/cloud/web/presentation/v.tsx", previousPath: "", change: "modified" },
      { path: "/workspace/cloud/README.md", previousPath: "", change: "modified" },
    ]);

    const collapsed = new Set(["web"]);
    const visibleTree = collectVisibleLocalGitFiles(tree, {
      viewMode: "tree",
      collapsedDirs: collapsed,
    });
    assert.deepEqual(
      visibleTree.map((item) => item.relativePath),
      ["docs/a.md", "README.md"],
    );

    // Collapsing only one nested branch leaves sibling folders navigable.
    const nestedCollapsed = new Set(["web/domain"]);
    const partialTree = collectVisibleLocalGitFiles(tree, {
      viewMode: "tree",
      collapsedDirs: nestedCollapsed,
    });
    assert.deepEqual(
      partialTree.map((item) => item.relativePath),
      ["docs/a.md", "web/presentation/v.tsx", "README.md"],
    );

    // Flat mode ignores collapsedDirs, and search auto-expansion uses an empty collapsed set.
    const visibleFlat = collectVisibleLocalGitFiles(tree, {
      viewMode: "flat",
      collapsedDirs: collapsed,
    });
    const expandedForSearch = collectVisibleLocalGitFiles(tree, {
      viewMode: "tree",
      collapsedDirs: new Set(),
    });
    assert.deepEqual(
      visibleFlat.map((item) => item.relativePath),
      ["docs/a.md", "web/domain/p.ts", "web/presentation/v.tsx", "README.md"],
    );
    assert.deepEqual(
      expandedForSearch.map((item) => item.relativePath),
      ["docs/a.md", "web/domain/p.ts", "web/presentation/v.tsx", "README.md"],
    );
  });

  it("computes 5-segment proportional diff bar counts across edge cases", () => {
    assert.deepEqual(computeDiffBarSegments(0, 0), { added: 0, deleted: 0, neutral: 5 });
    assert.deepEqual(computeDiffBarSegments(42, 0), { added: 5, deleted: 0, neutral: 0 });
    assert.deepEqual(computeDiffBarSegments(0, 18), { added: 0, deleted: 5, neutral: 0 });
    assert.deepEqual(computeDiffBarSegments(100, 1), { added: 4, deleted: 1, neutral: 0 });
    assert.deepEqual(computeDiffBarSegments(1, 100), { added: 1, deleted: 4, neutral: 0 });
    assert.deepEqual(computeDiffBarSegments(50, 50), { added: 3, deleted: 2, neutral: 0 });
  });
});

describe("pull-request-files patch parser & intra-line highlights", () => {
  it("splits hunk coordinates from enclosing symbol context and counts additions/deletions", () => {
    const raw = [
      "diff --git a/foo.ts b/foo.ts",
      "index 111..222 100644",
      "--- a/foo.ts",
      "+++ b/foo.ts",
      "@@ -10,4 +10,5 @@ export function renderDiff(",
      " const a = 1;",
      "-const mode = \"legacy\";",
      "+const mode = \"precision\";",
      "+const compact = true;",
      " return a;",
    ].join("\n");

    const extracted = extractUnifiedGitPatch(raw);
    assert.equal(extracted.kind, "patch");
    const stats = countPatchLineChanges(extracted.patch);
    assert.deepEqual(stats, { additions: 2, deletions: 1 });

    const lines = parsePullRequestPatch(extracted.patch);
    assert.equal(lines[0]?.kind, "hunk");
    if (lines[0]?.kind === "hunk") {
      assert.equal(lines[0].header, "@@ -10,4 +10,5 @@");
      assert.equal(lines[0].context, "export function renderDiff(");
    }

    const removed = lines[2];
    const added = lines[3];
    assert.equal(removed?.kind, "removed");
    assert.equal(added?.kind, "added");
    if (removed?.kind === "removed" && added?.kind === "added") {
      assert.ok(removed.highlights && removed.highlights.length > 0);
      assert.ok(added.highlights && added.highlights.length > 0);
      assert.equal(
        removed.text.slice(removed.highlights[0]!.start, removed.highlights[0]!.end),
        "legacy",
      );
      assert.equal(
        added.text.slice(added.highlights[0]!.start, added.highlights[0]!.end),
        "precision",
      );
    }
  });

  it("parses hunk coordinates cleanly even when trailing context contains U+2028 or U+2029", () => {
    const patch = [
      "@@ -120,3 +125,4 @@ const sep = \"a\u2028b\u2029c\";",
      " const before = true;",
      "-const label = \"old\";",
      "+const label = \"new\";",
      "+const extra = 1;",
    ].join("\n");

    const lines = parsePullRequestPatch(patch);
    assert.equal(lines[0]?.kind, "hunk");
    if (lines[0]?.kind === "hunk") {
      assert.equal(lines[0].header, "@@ -120,3 +125,4 @@");
      assert.equal(lines[0].context, "const sep = \"a\u2028b\u2029c\";");
    }
    assert.equal(lines[1]?.kind, "context");
    if (lines[1]?.kind === "context") {
      assert.equal(lines[1].oldLine, 120);
      assert.equal(lines[1].newLine, 125);
    }
    assert.equal(lines[2]?.kind, "removed");
    if (lines[2]?.kind === "removed") {
      assert.equal(lines[2].oldLine, 121);
    }
    assert.equal(lines[3]?.kind, "added");
    if (lines[3]?.kind === "added") {
      assert.equal(lines[3].newLine, 126);
    }
    assert.deepEqual(countPatchLineChanges(patch), { additions: 2, deletions: 1 });
  });

  it("preserves Unicode surrogate pairs (e.g. emoji) as atomic code points in intra-line highlights", () => {
    const patch = [
      "@@ -1,1 +1,1 @@",
      "-const mood = \"😀\";",
      "+const mood = \"😁\";",
    ].join("\n");

    const lines = parsePullRequestPatch(patch);
    const removed = lines[1];
    const added = lines[2];
    assert.equal(removed?.kind, "removed");
    assert.equal(added?.kind, "added");
    if (removed?.kind === "removed" && added?.kind === "added") {
      assert.ok(removed.highlights && removed.highlights.length === 1);
      assert.ok(added.highlights && added.highlights.length === 1);
      const removedSlice = removed.text.slice(
        removed.highlights[0]!.start,
        removed.highlights[0]!.end,
      );
      const addedSlice = added.text.slice(added.highlights[0]!.start, added.highlights[0]!.end);
      assert.equal(removedSlice, "😀");
      assert.equal(addedSlice, "😁");
      assert.equal(hasLoneSurrogate(removedSlice), false);
      assert.equal(hasLoneSurrogate(addedSlice), false);
    }

    // Also verify defensive clamping snaps misaligned UTF-16 mid-surrogate indices cleanly.
    const emojiText = "a😀b"; // indices: a=0, 😀=1..3, b=3
    assert.deepEqual(snapRangeToCodePointBoundaries(emojiText, 2, 2), { start: 1, end: 3 });
    assert.deepEqual(snapRangeToCodePointBoundaries(emojiText, 0, 2), { start: 0, end: 3 });
    assert.equal(
      emojiText.slice(
        snapRangeToCodePointBoundaries(emojiText, 2, 3).start,
        snapRangeToCodePointBoundaries(emojiText, 2, 3).end,
      ),
      "😀",
    );
  });

  it("enforces whole-patch cumulative intra-line highlight budgets and degrades gracefully to line-level diff", () => {
    const hunkLines: string[] = ["@@ -1,40 +1,40 @@"];
    for (let i = 0; i < 12; i += 1) {
      hunkLines.push(`-const item${i} = computeValue(alpha_${i}, beta_${i}, gamma_${i});`);
      hunkLines.push(`+const item${i} = computeValue(alpha_${i}, delta_${i}, gamma_${i});`);
      hunkLines.push(` const keep${i} = ${i};`);
    }
    const patch = hunkLines.join("\n");

    // Pair budget caps highlighted pairs and leaves later pairs cleanly line-level.
    const pairCapped = parsePullRequestPatch(patch, { maxInlinePairs: 3 });
    const highlightedRemovedByPairCap = pairCapped.filter(
      (line) => line.kind === "removed" && Boolean(line.highlights?.length),
    );
    assert.equal(highlightedRemovedByPairCap.length, 3);

    // Character budget degrades remaining pairs once cumulative chars are spent.
    const charCapped = parsePullRequestPatch(patch, { maxInlineChars: 260 });
    const highlightedRemovedByCharCap = charCapped.filter(
      (line) => line.kind === "removed" && Boolean(line.highlights?.length),
    );
    assert.ok(highlightedRemovedByCharCap.length > 0 && highlightedRemovedByCharCap.length < 12);

    // LCS DP cell budget stops inline diffing cleanly when exhausted.
    const lcsHunkLines: string[] = ["@@ -1,24 +1,24 @@"];
    for (let i = 0; i < 8; i += 1) {
      lcsHunkLines.push(`-const row_${i} = format(oldA_${i}, sharedMiddle_${i}, oldB_${i});`);
      lcsHunkLines.push(`+const row_${i} = format(newA_${i}, sharedMiddle_${i}, newB_${i});`);
      lcsHunkLines.push(` const sep_${i} = ${i};`);
    }
    const lcsCapped = parsePullRequestPatch(lcsHunkLines.join("\n"), {
      maxInlineLcsCells: 60,
    });
    const highlightedRemovedByLcsCap = lcsCapped.filter(
      (line) => line.kind === "removed" && Boolean(line.highlights?.length),
    );
    assert.ok(highlightedRemovedByLcsCap.length > 0 && highlightedRemovedByLcsCap.length < 8);

    // Default whole-patch budget prevents unbounded work on massive patches (e.g. 120 pairs).
    const hugeLines: string[] = ["@@ -1,360 +1,360 @@"];
    for (let i = 0; i < 120; i += 1) {
      hugeLines.push(`-const field_${i} = oldValue_${i};`);
      hugeLines.push(`+const field_${i} = newValue_${i};`);
      hugeLines.push(` // separator ${i}`);
    }
    const hugeParsed = parsePullRequestPatch(hugeLines.join("\n"));
    const hugeHighlighted = hugeParsed.filter(
      (line) => line.kind === "removed" && Boolean(line.highlights?.length),
    );
    assert.ok(hugeHighlighted.length > 0 && hugeHighlighted.length <= 64);
  });

  it("omits intra-line highlights when paired lines are completely unrelated", () => {
    const patch = [
      "@@ -1,1 +1,1 @@",
      "-alpha beta gamma delta",
      "+12345 67890 !@#$%",
    ].join("\n");
    const lines = parsePullRequestPatch(patch);
    const removed = lines[1];
    const added = lines[2];
    if (removed?.kind === "removed" && added?.kind === "added") {
      assert.equal(removed.highlights, undefined);
      assert.equal(added.highlights, undefined);
    }
  });
});
