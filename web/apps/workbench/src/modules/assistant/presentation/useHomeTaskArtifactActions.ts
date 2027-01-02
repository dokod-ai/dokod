import { useService } from "@dokod/infra/di";
import { IAssistantInbox } from "../contract";
import type { InboxService } from "../application/inbox-service";
import { useCallback, useRef } from "react";
import { playUiSound } from "@dokod/ui-system/sound";
import type { DokodTranslateFn } from "../../../i18n";
import type { AgentWorkbenchService, Thread } from "../../agent/contract";
import type { ICompanionSidebar } from "../../companion-sidebar/contract";
import { openDesktopBrowserPanel } from "../../browser/application/openPanel";
import type { DriveViewerEntry, IDriveItemViewer } from "../../drive/contract";
import type { IWebPreview } from "../../web-preview/contract";
import type { LocalGitDiffController } from "../contract";
import type {
  HomeTaskDeliverable,
  HomeTaskPeekData,
  HomeTaskPrimaryArtifact,
} from "../domain/homeTaskPeek";
import {
  buildHomeTaskAgentMeta,
  openHomeTaskGitArtifact,
  type HomeTaskAgentMeta,
  type HomeTaskComputers,
} from "./TaskPeekCard";
import { openTaskWebPreview } from "./openTaskWebPreview";
import type { HomeTaskEntry } from "./homeTaskRailShared";

const EMPTY_HOME_TASK_AGENT_META: HomeTaskAgentMeta = {
  agentComputerId: "",
  agentKey: "",
  agentLabel: "",
  computerLabel: "",
  computerLocation: "cloud",
  model: "",
  reasoningEffort: "",
  workspaceComputerId: "",
  workspaceLabel: "",
  workspaceLocation: "cloud",
};

export function deliverableToViewerEntry(
  item: HomeTaskDeliverable,
  previewAttachments: AgentWorkbenchService["previewAttachments"],
  inbox: InboxService,
): DriveViewerEntry | null {
  if (item.kind === "inbox-asset") {
    return {
      kind: "attachment",
      input: {
        attachmentId: item.key, name: item.label, mimeType: item.mimeType,
        resolver: inbox.createAssetPreviewResolver(item.itemId, item.asset),
        saveSource: { kind: "inbox", itemId: item.itemId, assetId: item.asset.id },
      },
    };
  }
  if (item.kind === "drive-item") {
    return { kind: "item", itemId: item.itemId };
  }
  if (item.kind === "attachment" || item.kind === "video") {
    const cached = previewAttachments.peekContent(item.attachmentId);
    return {
      kind: "attachment",
      input: {
        attachmentId: item.attachmentId,
        name: item.label || cached?.fileName || item.attachmentId,
        mimeType:
          cached?.mimeType ||
          item.mimeType ||
          (item.kind === "video" ? "video/*" : undefined),
        initialUrl: cached?.url,
        thumbnailUrl: cached?.previewUrl,
        resolver: previewAttachments,
      },
    };
  }
  if (item.kind === "image") {
    const cached = previewAttachments.peekContent(item.attachmentId);
    return {
      kind: "attachment",
      input: {
        attachmentId: item.attachmentId,
        name: item.label || cached?.fileName || item.attachmentId,
        mimeType: cached?.mimeType || item.mimeType || "image/*",
        initialUrl: cached?.url,
        thumbnailUrl: cached?.previewUrl,
        resolver: previewAttachments,
      },
    };
  }
  return null;
}

interface HomeTaskArtifactActionsOptions {
  readonly entryById: ReadonlyMap<string, HomeTaskEntry>;
  readonly workbenchThreadById: ReadonlyMap<string, Thread>;
  readonly homeComputers: HomeTaskComputers;
  readonly peekByThreadId: ReadonlyMap<string, HomeTaskPeekData>;
  readonly sidebarScopeKey: string | null;
  readonly t: DokodTranslateFn;
  readonly dismissPeekAndRowTooltip: () => void;
  readonly suspendPeekForDrawer: (threadId: string) => void;
  readonly onSelectThread: (threadId: string) => void;
  readonly driveViewer: IDriveItemViewer;
  readonly localGitDiff: LocalGitDiffController;
  readonly sidebar: ICompanionSidebar;
  readonly webPreview: IWebPreview;
  readonly workbench: AgentWorkbenchService;
}

export function useHomeTaskArtifactActions({
  entryById,
  workbenchThreadById,
  homeComputers,
  peekByThreadId,
  sidebarScopeKey,
  t,
  dismissPeekAndRowTooltip,
  suspendPeekForDrawer,
  onSelectThread,
  driveViewer,
  localGitDiff,
  sidebar,
  webPreview,
  workbench,
}: HomeTaskArtifactActionsOptions) {
  const inbox = useService(IAssistantInbox);
  const openActionContextRef = useRef({
    entryById,
    workbenchThreadById,
    homeComputers,
    peekByThreadId,
    sidebarScopeKey,
    t,
  });
  openActionContextRef.current = {
    entryById,
    workbenchThreadById,
    homeComputers,
    peekByThreadId,
    sidebarScopeKey,
    t,
  };

  const handleOpenArtifact = useCallback(
    (threadId: string, artifact: HomeTaskPrimaryArtifact) => {
      const ctx = openActionContextRef.current;
      if (artifact.kind === "git-diff") {
        suspendPeekForDrawer(threadId);
        const targetThread = ctx.entryById.get(threadId)?.thread ?? ctx.workbenchThreadById.get(threadId);
        const meta = targetThread
          ? buildHomeTaskAgentMeta(targetThread, {
              management: workbench.management,
              ...ctx.homeComputers,
              t: ctx.t,
            })
          : EMPTY_HOME_TASK_AGENT_META;
        openHomeTaskGitArtifact({
          artifact,
          thread: targetThread,
          meta,
          workspace: meta.workspaceComputerId
            ? ctx.homeComputers.computerById.get(meta.workspaceComputerId)
            : undefined,
          diff: ctx.peekByThreadId.get(threadId)?.diff,
          localGitDiff,
          sidebar,
        });
        return;
      }
      playUiSound("tick");
      if (artifact.kind === "external-link") {
        dismissPeekAndRowTooltip();
        if (!openDesktopBrowserPanel(sidebar, ctx.sidebarScopeKey, artifact.url)) {
          window.open(artifact.url, "_blank", "noopener,noreferrer");
        }
        return;
      }
      if (artifact.kind === "web-preview") {
        if (openDesktopBrowserPanel(sidebar, ctx.sidebarScopeKey, artifact.url)) {
          dismissPeekAndRowTooltip();
        } else if (ctx.sidebarScopeKey && !webPreview.open(artifact.url, ctx.sidebarScopeKey)) {
          suspendPeekForDrawer(threadId);
        } else {
          dismissPeekAndRowTooltip();
          window.open(artifact.url, "_blank", "noopener,noreferrer");
        }
        return;
      }
      if (artifact.kind === "drive-item") {
        if (ctx.sidebarScopeKey) {
          suspendPeekForDrawer(threadId);
          webPreview.openDriveItem({
            scopeKey: ctx.sidebarScopeKey,
            itemId: artifact.itemId,
            name: artifact.label,
            mimeType: artifact.mimeType,
          });
        } else {
          dismissPeekAndRowTooltip();
          onSelectThread(threadId);
        }
        return;
      }
      if (artifact.kind === "attachment") {
        if (ctx.sidebarScopeKey) {
          suspendPeekForDrawer(threadId);
          webPreview.openAttachment({
            scopeKey: ctx.sidebarScopeKey,
            attachmentId: artifact.attachmentId,
            name: artifact.label,
            mimeType: artifact.mimeType,
            resolver: workbench.previewAttachments,
          });
        } else {
          dismissPeekAndRowTooltip();
          onSelectThread(threadId);
        }
      }
    },
    [
      dismissPeekAndRowTooltip,
      localGitDiff,
      onSelectThread,
      sidebar,
      suspendPeekForDrawer,
      webPreview,
      workbench.management,
      workbench.previewAttachments,
    ],
  );

  const handleOpenDeliverable = useCallback(
    (threadId: string, deliverable: HomeTaskDeliverable) => {
      playUiSound("tick");
      if (deliverable.kind === "web-preview") {
        openTaskWebPreview(sidebar, webPreview, deliverable.url);
        return;
      }
      if (deliverable.kind === "external-link") {
        if (!openDesktopBrowserPanel(sidebar, sidebar.store.scopeKey, deliverable.url)) {
          window.open(deliverable.url, "_blank", "noopener,noreferrer");
        }
        return;
      }

      const taskDeliverables =
        openActionContextRef.current.peekByThreadId.get(threadId)?.deliverables ?? [deliverable];
      const galleryEntries: DriveViewerEntry[] = [];
      let targetIndex = -1;

      for (const item of taskDeliverables) {
        const entry = deliverableToViewerEntry(item, workbench.previewAttachments, inbox);
        if (!entry) continue;
        if (item.key === deliverable.key) {
          targetIndex = galleryEntries.length;
        }
        galleryEntries.push(entry);
      }

      if (targetIndex === -1) {
        const fallbackEntry = deliverableToViewerEntry(deliverable, workbench.previewAttachments, inbox);
        if (fallbackEntry) {
          targetIndex = galleryEntries.length;
          galleryEntries.push(fallbackEntry);
        }
      }

      if (galleryEntries.length > 0 && targetIndex >= 0) {
        driveViewer.openGallery(galleryEntries, targetIndex);
        return;
      }

      onSelectThread(threadId);
    },
    [driveViewer, onSelectThread, sidebar, webPreview, workbench.previewAttachments],
  );

  return { handleOpenArtifact, handleOpenDeliverable };
}
