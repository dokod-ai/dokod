import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const I18N_STUB_URL =
  "data:text/javascript,export function t(key){return key;}";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.endsWith("/i18n") || specifier === "../../../i18n") {
      return { url: I18N_STUB_URL, shortCircuit: true };
    }
    if (
      (specifier.startsWith("./") || specifier.startsWith("../")) &&
      !/\.[a-z0-9]+$/i.test(specifier) &&
      context.parentURL?.startsWith("file:")
    ) {
      const base = new URL(specifier, context.parentURL);
      for (const candidate of [`${base.href}.ts`, `${base.href}/index.ts`]) {
        if (existsSync(fileURLToPath(candidate))) {
          return {
            url: pathToFileURL(fileURLToPath(candidate)).href,
            shortCircuit: true,
          };
        }
      }
    }
    return nextResolve(specifier, context);
  },
});

const {
  deriveGitHubConnectionsSummary,
  formatGitHubFilterEditorValue,
  formatGitHubFilterValue,
  getGitHubTriggerRepositoryIssue,
  writableGitHubTrigger,
} = await import("./github.ts");

function makeGitHubState(
  overrides: Partial<{
    loading: boolean;
    available: boolean;
    error: string;
    repositories: Array<{ id: string; status: string }>;
    checking: boolean;
    userError: string;
    connection: {
      status: "disconnected" | "connected" | "reauth_required";
      enabled: boolean;
    } | null;
  }> = {},
) {
  return {
    loading: overrides.loading ?? false,
    available: overrides.available ?? true,
    error: overrides.error ?? "",
    repositories: overrides.repositories ?? [],
    userAccess: {
      checking: overrides.checking ?? false,
      error: overrides.userError ?? "",
      connection:
        overrides.connection === undefined
          ? { status: "connected" as const, enabled: true }
          : overrides.connection,
    },
  };
}

describe("deriveGitHubConnectionsSummary", () => {

  it("ignores unreferenced revoked repos while flagging referenced revoked or truly unhealthy repos", () => {
    // Unreferenced revoked repo must NOT cause a global warning or inflate activeCount.
    const healthyWithRevokedHistory = deriveGitHubConnectionsSummary(
      makeGitHubState({
        repositories: [
          { id: "conn-1", status: "active" },
          { id: "conn-old", status: "revoked" },
        ],
      }),
      [{ repositoryConnectionId: "conn-1" }],
    );
    assert.equal(healthyWithRevokedHistory.activeCount, 1);
    assert.equal(healthyWithRevokedHistory.revokedCount, 1);
    assert.equal(healthyWithRevokedHistory.unhealthyCount, 0);
    assert.equal(healthyWithRevokedHistory.hasMissingSelectedRepository, false);
    assert.deepEqual(healthyWithRevokedHistory.statusPill, {
      tone: "green",
      kind: "connected",
      activeCount: 1,
    });
    assert.equal(healthyWithRevokedHistory.inlineBanner, null);

    // Draft referencing a revoked repo MUST flag attention.
    const referencingRevoked = deriveGitHubConnectionsSummary(
      makeGitHubState({
        repositories: [
          { id: "conn-1", status: "active" },
          { id: "conn-old", status: "revoked" },
        ],
      }),
      [{ repositoryConnectionId: "conn-old" }],
    );
    assert.equal(referencingRevoked.hasMissingSelectedRepository, true);
    assert.deepEqual(referencingRevoked.statusPill, {
      tone: "amber",
      kind: "attention",
      activeCount: 1,
    });

    // Non-revoked unhealthy repo MUST flag attention.
    const unhealthyRepo = deriveGitHubConnectionsSummary(
      makeGitHubState({
        repositories: [
          { id: "conn-1", status: "active" },
          { id: "conn-2", status: "inactive" },
        ],
      }),
      [{ repositoryConnectionId: "conn-1" }],
    );
    assert.equal(unhealthyRepo.unhealthyCount, 1);
    assert.deepEqual(unhealthyRepo.statusPill, {
      tone: "amber",
      kind: "attention",
      activeCount: 1,
    });
  });
});

describe("getGitHubTriggerRepositoryIssue", () => {
  it("distinguishes disconnected/missing bindings from inactive repo connections", () => {
    const repos = [
      { id: "conn-active", status: "active" },
      { id: "conn-revoked", status: "revoked" },
      { id: "conn-inactive", status: "inactive" },
    ];

    assert.equal(getGitHubTriggerRepositoryIssue("", repos), null);
    assert.equal(getGitHubTriggerRepositoryIssue("conn-active", repos), null);
    assert.equal(getGitHubTriggerRepositoryIssue("conn-replaced", repos), "disconnected");
    assert.equal(getGitHubTriggerRepositoryIssue("conn-revoked", repos), "disconnected");
    assert.equal(getGitHubTriggerRepositoryIssue("conn-inactive", repos), "inactive");
  });
});

describe("GitHub filter helpers", () => {

  it("strips empty filter entries and display repository name on write while keeping string whitespace", () => {
    assert.deepEqual(
      writableGitHubTrigger({
        type: "github",
        event: "pr_ready",
        repositoryConnectionId: "conn-1",
        repository: "acme/repo",
        branches: [" main ", ""],
        labels: ["   "],
        excludeDrafts: true,
        ignoreBaseFailures: false,
        contains: "   ",
        regex: "^/review ",
      }),
      {
        type: "github",
        event: "pr_ready",
        repositoryConnectionId: "conn-1",
        branches: ["main"],
        excludeDrafts: true,
        contains: "   ",
        regex: "^/review ",
      },
    );
  });
});
