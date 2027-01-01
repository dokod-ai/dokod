import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { proxy } from "valtio/vanilla";
import { CompanionSidebarService } from "../../companion-sidebar/application/companionSidebarService.ts";
import { bindRightPaneCoordination } from "./right-pane-coordinator.ts";

function makeCoordinatorHarness() {
  const workbenchStore = proxy({
    surface: "home" as "home" | "workspaces",
    taskDrawerThreadId: "",
    taskDrawerOpenSeq: 0,
  });
  const inboxStore = proxy({
    selectedId: null as string | null,
    preview: null as unknown,
  });
  const prStore = proxy({
    active: null as { readonly key: string; readonly sourceInboxItemId?: string } | null,
  });
  const localGitDiffStore = proxy({ open: false });
  const liveThreadsStore = proxy({ open: false });
  const sidebar = new CompanionSidebarService();
  sidebar.setScope("assistant:main");

  let orderLockReleaseCount = 0;

  const dispose = bindRightPaneCoordination({
    workbench: {
      store: workbenchStore,
      closeTaskDrawer() {
        workbenchStore.taskDrawerThreadId = "";
      },
    } as never,
    inbox: {
      store: inboxStore,
      select(id: string | null) {
        inboxStore.selectedId = id;
        if (id === null) orderLockReleaseCount += 1;
      },
      closePreview() {
        inboxStore.preview = null;
      },
      releaseOrderLock() {
        orderLockReleaseCount += 1;
      },
    } as never,
    pullRequestViewer: {
      store: prStore,
      close() {
        prStore.active = null;
      },
    } as never,
    localGitDiff: {
      store: localGitDiffStore,
      close() {
        localGitDiffStore.open = false;
      },
    } as never,
    liveThreads: {
      store: liveThreadsStore,
      closeWall() {
        liveThreadsStore.open = false;
      },
    } as never,
    sidebar,
  });

  return {
    workbenchStore,
    inboxStore,
    prStore,
    sidebar,
    get orderLockReleaseCount() {
      return orderLockReleaseCount;
    },
    dispose: () => {
      dispose();
      sidebar.dispose();
    },
  };
}

async function flushValtio() {
  await Promise.resolve();
  await Promise.resolve();
}

describe("bindRightPaneCoordination", () => {
  it("suspends an unchanged open sidebar when Task Detail opens and restores it on close", async () => {
    const h = makeCoordinatorHarness();
    try {
      h.sidebar.open("assistant:main", { kind: "computer", key: "ws-1", payload: {} });
      await flushValtio();
      assert.equal(h.sidebar.store.open, true);

      h.workbenchStore.taskDrawerThreadId = "task-1";
      h.workbenchStore.taskDrawerOpenSeq += 1;
      await flushValtio();

      assert.equal(h.sidebar.store.open, false);

      h.workbenchStore.taskDrawerThreadId = "";
      await flushValtio();

      assert.equal(h.sidebar.store.open, true);
    } finally {
      h.dispose();
    }
  });

  it("keeps newly opened subtask sidebar visible when parent task drawer is anchored in the same batch", async () => {
    const h = makeCoordinatorHarness();
    try {
      h.workbenchStore.taskDrawerThreadId = "task-arch";
      h.workbenchStore.taskDrawerOpenSeq += 1;
      h.sidebar.open("assistant:main", { kind: "subtask", key: "task-arch:child-1", payload: {} });
      await flushValtio();

      assert.equal(h.sidebar.store.open, true);
      assert.equal(h.workbenchStore.taskDrawerThreadId, "task-arch");
    } finally {
      h.dispose();
    }
  });

  it("suspends a scope-restored old sidebar when switching scope and opening Task Detail in the same batch", async () => {
    const h = makeCoordinatorHarness();
    try {
      h.sidebar.open("assistant:main", { kind: "computer", key: "ws-1", payload: {} });
      await flushValtio();
      h.sidebar.setScope("assistant:other");
      await flushValtio();
      assert.equal(h.sidebar.store.open, false);

      // Switching back to assistant:main restores its old open sidebar; opening Task Detail
      // in the same batch must still suspend that restored sidebar rather than letting it occlude the task.
      h.sidebar.setScope("assistant:main");
      h.workbenchStore.taskDrawerThreadId = "task-2";
      h.workbenchStore.taskDrawerOpenSeq += 1;
      await flushValtio();

      assert.equal(h.sidebar.store.open, false);
      assert.equal(h.workbenchStore.taskDrawerThreadId, "task-2");
    } finally {
      h.dispose();
    }
  });

  it("does not restore a suspended sidebar after unconditional sidebar.close() before closing Task Detail", async () => {
    const h = makeCoordinatorHarness();
    try {
      h.sidebar.open("assistant:main", { kind: "subtask", key: "task-1:child-1", payload: {} });
      await flushValtio();

      h.workbenchStore.taskDrawerThreadId = "task-2";
      h.workbenchStore.taskDrawerOpenSeq += 1;
      await flushValtio();
      assert.equal(h.sidebar.store.open, false);

      // Unconditional close clears suspension before Task Detail closes.
      h.sidebar.close();
      h.workbenchStore.taskDrawerThreadId = "";
      await flushValtio();

      assert.equal(h.sidebar.store.open, false);
    } finally {
      h.dispose();
    }
  });

  it("coordinates prDrawerOpen and inboxDetailOpen distinctly while preserving order lock for Inbox PR transitions", async () => {
    const h = makeCoordinatorHarness();
    try {
      h.sidebar.open("assistant:main", { kind: "computer", key: "ws-1", payload: {} });
      await flushValtio();
      assert.equal(h.sidebar.store.open, true);

      // 1. Open non-PR Inbox detail -> suspends sidebar.
      h.inboxStore.selectedId = "mail-1";
      await flushValtio();
      assert.equal(h.sidebar.store.open, false);

      // 2. Navigate from Mail to Inbox PR -> keeps the order lock and the sidebar suspended.
      h.inboxStore.selectedId = null;
      h.prStore.active = { key: "acme/web#42", sourceInboxItemId: "pr-item-42" };
      await flushValtio();
      assert.equal(h.orderLockReleaseCount, 0);
      assert.equal(h.sidebar.store.open, false);

      // 3. Switch from Inbox PR to non-Inbox Chat PR -> releases Inbox order lock while PR drawer stays open.
      h.prStore.active = { key: "acme/web#99" };
      await flushValtio();
      assert.equal(h.orderLockReleaseCount, 1);
      assert.equal(h.sidebar.store.open, false);

      // 4. Open another Inbox item -> closes PR drawer and keeps sidebar suspended under inbox-detail.
      h.inboxStore.selectedId = "mail-2";
      await flushValtio();
      assert.equal(h.prStore.active, null);
      assert.equal(h.sidebar.store.open, false);

      // 5. Close Inbox detail -> restores sidebar.
      h.inboxStore.selectedId = null;
      await flushValtio();
      assert.equal(h.sidebar.store.open, true);
    } finally {
      h.dispose();
    }
  });

  it("resumes sidebar and releases order lock when an Inbox-opened PR drawer closes directly", async () => {
    const h = makeCoordinatorHarness();
    try {
      h.sidebar.open("assistant:main", { kind: "computer", key: "ws-1", payload: {} });
      await flushValtio();

      h.prStore.active = { key: "acme/web#42", sourceInboxItemId: "pr-item-42" };
      await flushValtio();
      assert.equal(h.sidebar.store.open, false);

      h.prStore.active = null;
      await flushValtio();
      assert.equal(h.sidebar.store.open, true);
      assert.equal(h.orderLockReleaseCount, 1);
    } finally {
      h.dispose();
    }
  });
});
