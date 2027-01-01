import type { DokodClient } from "@dokod/sdk";
import {
  COMPUTER_MENTION_KIND,
  parseComputerMentionHref,
  registerAgentCustomMentionKind,
} from "../../shared/chat/mentions";
import { ComputerMentionPill } from "./presentation/ComputerMentionPill";
import { MentionPill } from "@dokod/ui-system/components/mention-pill";
import { createElement } from "react";
import { parseConnectorMention } from "../computers/contract";
import { parseCustomMCPMention } from "../custom-mcp/contract";
import {
  IDriveItemSummaryCatalog,
  IDriveItemViewer,
  parseDriveItemMention,
  resolveDriveFileIconKey,
} from "../drive/contract";
import { DriveMentionPill, preloadDriveItemViewerDialog } from "../drive/presentation";
import {
  preloadAttachmentPreviewPanel,
  preloadWebsitePreviewPanel,
} from "../web-preview/presentation";
import { parseAutomationMention } from "../automations/contract";
import { AutomationMentionCard } from "../automations/presentation";
import { INBOX_ITEM_MENTION_KIND, parseInboxItemMention } from "../assistant/contract";
import { InboxMentionPill } from "../assistant/presentation/InboxMentionPill";
import { parseDokodArtifactMention } from "./domain/runDeliverables";
import { parseWebPreviewMention } from "./domain/webPreviewMentions";
import { bootstrapArtifactIconUrls } from "@dokod/ui-system/icons/icon-assets";
import { WebIcon } from "@dokod/ui-system/icons/system-icons";
import {
  ServiceRegistry,
  ServiceOwnership,
  createDecorator,
  type IInstantiationService,
} from "@dokod/infra/di";
import { threadAcceptsInput, type Account, type WorkbenchSurface } from "./domain/models";
import { AccountService } from "./application/accountService";
import { WorkbenchView } from "./application/workbenchView";
import { ISettings } from "../settings/contract";
import { registerVoiceCallServices } from "../voice-call/composition";
import { browserWorkbenchPreferences } from "./infrastructure/web/workbenchPreferences";
import { AccountRealtime } from "./infrastructure/web/accountRealtime";
import { createBrowserWorkbenchVisibility } from "./infrastructure/web/workbenchVisibility";
import { createDokodHttp } from "./infrastructure/web/dokodHttp";
import { IAgentManagement } from "../agent-management/contract";
import { IComputerDirectory } from "../computer-directory/contract";
import {
  createWebComputerPort,
  registerComputerServices,
} from "../computers/composition";
import { IAgentWorkbench, type AgentWorkbenchService } from "./contract";
import { ICompanionSidebar } from "../companion-sidebar/contract";
import { IWebPreview } from "../web-preview/contract";
import { citeToThreadComposer } from "./presentation/sidebarCite";
import { registerCloudBrowserServices } from "../browser/composition";
import { IWebsiteAnnotations } from "../web-preview/contract";
import { annotateWebsiteComment } from "./infrastructure/web/websiteCommentImages";
import { registerWebsiteCommentMentions } from "./infrastructure/web/websiteCommentMentions";
import { registerMessageQuoteMentions } from "./infrastructure/web/messageQuoteMentions";
import { registerEnvironmentVariableServices } from "../environment-variables/composition";
import { subscribeKey } from "valtio/vanilla/utils";
import { t } from "../../i18n";
import { bindWebsitePreviewContext } from "./application/websitePreviewContext";

let agentRichTextRegistered = false;

export function registerAgentRichText(): void {
  if (agentRichTextRegistered) return;
  agentRichTextRegistered = true;
  registerWebsiteCommentMentions();
  registerMessageQuoteMentions();
  registerAgentCustomMentionKind({
    kind: COMPUTER_MENTION_KIND,
    clickable: false,
    present(mention, href) {
      const ref = parseComputerMentionHref(href);
      if (!ref) return null;
      return { name: mention.label.trim() || ref.computerId };
    },
    renderChip(context) {
      return createElement(ComputerMentionPill, {
        href: context.href,
        fallbackName: context.name,
        removable: context.isEditable,
        removeButtonProps: context.removeButtonProps,
      });
    },
  });
  registerAgentCustomMentionKind({
    kind: "connector",
    clickable: true,
    present(mention, href) {
      return parseConnectorMention(href) && mention.label.trim() ? { name: mention.label.trim(), summary: t("agent.mentions.connector") } : null;
    },
    renderChip(context) {
      return createElement(MentionPill, {
        kind: "app",
        label: context.name,
        className: "top-0 max-w-full",
        removable: context.isEditable,
        removeButtonProps: context.removeButtonProps,
        withTooltipProvider: false,
      });
    },
  });
  registerAgentCustomMentionKind({
    kind: "custom-mcp",
    clickable: true,
    present(mention, href) {
      return parseCustomMCPMention(href) && mention.label.trim() ? { name: mention.label.trim(), summary: t("agent.mentions.customMcp") } : null;
    },
    renderChip(context) {
      return createElement(MentionPill, {
        kind: "app",
        label: context.name,
        className: "top-0 max-w-full",
        removable: context.isEditable,
        removeButtonProps: context.removeButtonProps,
        withTooltipProvider: false,
      });
    },
  });
  registerAgentCustomMentionKind({
    kind: "drive-item",
    clickable: true,
    present(mention, href) {
      if (!parseDriveItemMention(href)) return null;
      const name = mention.label.trim() || mention.entityId.trim();
      return name ? { name, summary: t("agent.mentions.drive") } : null;
    },
    renderChip(context) {
      return createElement(DriveMentionPill, {
        href: context.href,
        fallbackName: context.name,
        removable: context.isEditable,
        removeButtonProps: context.removeButtonProps,
      });
    },
  });
  registerAgentCustomMentionKind({
    kind: "automation",
    clickable: true,
    display: "card",
    present(mention, href) {
      if (!parseAutomationMention(href)) return null;
      const name = mention.label.trim() || mention.entityId.trim();
      return name ? { name, summary: t("agent.mentions.automation") } : null;
    },
    renderChip(context) {
      return createElement(AutomationMentionCard, {
        href: context.href,
        fallbackTitle: context.name,
        compact: context.isEditable || context.inline === true,
        removable: context.isEditable,
        removeButtonProps: context.removeButtonProps,
      });
    },
  });
  registerAgentCustomMentionKind({
    kind: INBOX_ITEM_MENTION_KIND,
    clickable: true,
    present(mention, href) {
      if (!parseInboxItemMention(href)) return null;
      const name = mention.label.trim() || mention.entityId.trim();
      return name ? { name, summary: t("agent.mentions.inboxItem") } : null;
    },
    renderChip(context) {
      return createElement(InboxMentionPill, {
        href: context.href,
        fallbackName: context.name,
        removable: context.isEditable,
        removeButtonProps: context.removeButtonProps,
      });
    },
  });
  registerAgentCustomMentionKind({
    kind: "artifact",
    clickable: true,
    present(mention, href) {
      const ref = parseDokodArtifactMention(href);
      if (!ref) return null;
      const name = mention.label.trim() || ref.artifactId;
      return name ? { name } : null;
    },
    renderChip(context) {
      const ref = parseDokodArtifactMention(context.href);
      const iconKey = resolveDriveFileIconKey(context.name, ref?.mimeType);
      return createElement(MentionPill, {
        kind: "file",
        fileKind: "file",
        icon: createElement("img", {
          alt: "",
          "aria-hidden": "true",
          className: "size-full object-contain",
          decoding: "async",
          draggable: false,
          src: bootstrapArtifactIconUrls[iconKey],
        }),
        label: context.name,
        className: "top-0 max-w-full",
        removable: context.isEditable,
        removeButtonProps: context.removeButtonProps,
        withTooltipProvider: false,
      });
    },
  });
  registerAgentCustomMentionKind({
    kind: "web-preview",
    clickable: true,
    present(mention, href) {
      const ref = parseWebPreviewMention(href);
      if (!ref) return null;
      const name = mention.label.trim() || ref.host;
      return name ? { name, summary: ref.host } : null;
    },
    renderChip(context) {
      return createElement(MentionPill, {
        kind: "app",
        icon: createElement(WebIcon, { size: 13, "aria-hidden": true }),
        label: context.name,
        className: "top-0 max-w-full",
        removable: context.isEditable,
        removeButtonProps: context.removeButtonProps,
        withTooltipProvider: false,
      });
    },
  });
}
const IWebsiteContextLifetime = createDecorator<{ readonly _serviceBrand: undefined; dispose(): void }>("workbench-website-context-lifetime");
const IComputerHintsLifetime = createDecorator<{ readonly _serviceBrand: undefined; dispose(): void }>("workbench-computer-hints-lifetime");
export { createDokodHttp } from "./infrastructure/web/dokodHttp";
export function createAgentWorkbenchScope(
  account: Account,
  dokod: DokodClient,
  parent: IInstantiationService,
  initialSurface: WorkbenchSurface,
  registerHostServices: (registry: ServiceRegistry, workbench: AgentWorkbenchService) => void,
) {
  registerAgentRichText();
  const basePort = createDokodHttp(dokod);
  const driveSummaryCatalog = parent.invokeFunction((accessor) =>
    accessor.get(IDriveItemSummaryCatalog),
  );
  const driveViewer = parent.invokeFunction((accessor) =>
    accessor.get(IDriveItemViewer),
  );
  const port = basePort.driveItems
    ? {
        ...basePort,
        driveItems: async (query: string, signal: AbortSignal) => {
          const items = await basePort.driveItems!(query, signal);
          driveSummaryCatalog.seed(items);
          return items;
        },
      }
    : basePort;
  const registry = new ServiceRegistry();
  registerEnvironmentVariableServices(registry, dokod.environmentVariable);
  const annotations = parent.invokeFunction(accessor => accessor.get(IWebsiteAnnotations));
  const visibility = createBrowserWorkbenchVisibility();
  const computers = parent.invokeFunction((accessor) => accessor.get(IComputerDirectory));
  const service = new AccountService(
    account,
    port,
    new AccountRealtime(port, account.id),
    computers,
    parent.invokeFunction((accessor) => accessor.get(IAgentManagement)),
    new WorkbenchView(browserWorkbenchPreferences(account.id)),
    initialSurface,
    visibility,
    thread => {
      const releasePreparation = thread.configureWebsiteComments({
        annotate: annotateWebsiteComment,
        release: sources => annotations.release(sources),
      });
      const releaseResourcePrefetch = thread.configureResourcePrefetch({
        ensureDriveSummary: (itemId) => driveSummaryCatalog.ensure(itemId),
        prefetchDrivePreview: (itemId, options) =>
          driveViewer.prefetchItemPreview(itemId, options),
        preloadPreviewPanel: (kind, options) => {
          if (kind === "attachment") {
            preloadAttachmentPreviewPanel();
          } else if (kind === "website") {
            preloadWebsitePreviewPanel();
          } else if (kind === "lightbox") {
            preloadDriveItemViewerDialog(options);
          }
        },
      });
      const releaseDraft = annotations.bindDraft({
        threadId: thread.store.thread.id,
        canEdit: () => !thread.store.thread.readOnlyReason && threadAcceptsInput(thread.store.thread.status),
        read: id => thread.store.websiteComments.find(comment => comment.id === id),
        list: () => thread.store.websiteComments,
        subscribe: listener => {
          const releaseComments = subscribeKey(thread.store, "websiteComments", listener);
          const releaseThread = subscribeKey(thread.store, "thread", listener);
          return () => { releaseComments(); releaseThread(); };
        },
        save: (comment, snapshot) => thread.saveWebsiteComment(comment, snapshot),
        addFiles: (files) => {
          if (thread.store.thread.readOnlyReason || !threadAcceptsInput(thread.store.thread.status)) {
            return false;
          }
          thread.addFiles(files);
          thread.focusComposer();
          return true;
        },
        invalidate: (frameId, reason, layoutTokens) => thread.invalidateWebsiteComments(frameId, reason, layoutTokens),
      });
      return () => { releaseDraft(); releaseResourcePrefetch(); releasePreparation(); };
    },
    (itemId) => driveSummaryCatalog.ensure(itemId),
  );
  registerHostServices(registry, service);
  registerVoiceCallServices(registry, dokod, parent.invokeFunction((accessor) => accessor.get(ISettings)));
  // The realtime connection lives in this scope; the Account-scoped directory
  // follows its computer hints for as long as the scope lives.
  const releaseComputerHints = computers.follow({
    onChanged: (handlers) => service.onRealtimeHint("dokod.computer.changed", {
      apply: ({ computerId }) => handlers.apply(computerId),
      reread: handlers.reread,
    }),
  });
  registry.registerInstance(IComputerHintsLifetime, {
    _serviceBrand: undefined,
    dispose: releaseComputerHints,
  }, { ownership: ServiceOwnership.Owned });
  registerComputerServices(registry, {
    port: createWebComputerPort(dokod),
    directory: computers,
    management: service.management,
    accountSkillUpdates: {
      onChanged: (changed) => service.onRealtimeHint("dokod.account_skill.changed", {
        apply: changed,
        reread: changed,
      }),
      onForeground: visibility.onForeground,
    },
    gitHubConnectionUpdates: {
      onChanged: (changed) => service.onRealtimeHint("dokod.github_connection.changed", {
        apply: changed,
        reread: changed,
      }),
    },
  });
  registerCloudBrowserServices(
    registry,
    dokod.browser,
    (changed) =>
      service.onRealtimeHint("dokod.browser.tabs.changed", { apply: changed, reread: changed }),
    {
      stop: (threadId) => service.stopThread(threadId),
      peek: (threadId) =>
        service.peekThread(threadId)?.agentKey ??
        service.taskProgress.peekThreadMetadata(threadId)?.agentKey,
      read: async (threadId) => {
        const cached =
          service.peekThread(threadId)?.agentKey ??
          service.taskProgress.peekThreadMetadata(threadId)?.agentKey;
        if (cached) return cached;
        const thread = await service.taskProgress.readThreadMetadata(threadId);
        return thread?.agentKey;
      },
      readRunModel: async (threadId) => {
        const latest = service.peekThread(threadId)?.latestRunModel ??
          service.taskProgress.peekThreadMetadata(threadId)?.latestRunModel;
        return latest ?? (await service.taskProgress.readThreadMetadata(threadId))?.latestRunModel;
      },
      peekTitle: (threadId) => {
        const title =
          service.peekThread(threadId)?.title ??
          service.taskProgress.peekThreadMetadata(threadId)?.title;
        return title?.trim() || undefined;
      },
      readTitle: async (threadId) => {
        const cached =
          service.peekThread(threadId)?.title ??
          service.taskProgress.peekThreadMetadata(threadId)?.title;
        if (cached?.trim()) return cached.trim();
        const thread = await service.taskProgress.readThreadMetadata(threadId);
        return thread?.title?.trim() || undefined;
      },
    },
  );
  registry.registerInstance(IAgentWorkbench, service, {
    ownership: ServiceOwnership.Owned,
  });
  let releaseWebsiteContext: (() => void) | undefined;
  // Parent Account disposal also disposes this child directly, without calling
  // the returned scope wrapper. Keep the subscription owned by the DI scope.
  registry.registerInstance(IWebsiteContextLifetime, {
    _serviceBrand: undefined,
    dispose: () => { releaseWebsiteContext?.(); releaseWebsiteContext = undefined; },
  }, { ownership: ServiceOwnership.Owned });
  const container = parent.createChild(registry.makeCollection());
  releaseWebsiteContext = bindWebsitePreviewContext(
    parent.invokeFunction(accessor => accessor.get(ICompanionSidebar)),
    service.store,
  );
  parent.invokeFunction(accessor => accessor.get(IWebPreview)).bindTabFiles({
    resolver: service.previewAttachments,
    verifiedMacPathOf: (id) => service.verifiedMacAttachmentPath(id),
    verifyMacPath: (id, options) => service.verifyMacAttachmentPath(id, options),
    sourceIsCloudOf: (id, threadId) => service.attachmentSourceIsCloud(id, threadId),
    citeIn: (scopeKey) => {
      const thread = service.peekLoadedThread(scopeKey.slice(scopeKey.indexOf(":") + 1));
      if (!thread || thread.store.thread.readOnlyReason || !threadAcceptsInput(thread.store.thread.status)) return undefined;
      return (target) => void citeToThreadComposer(thread, target);
    },
  });
  return {
    service: service as AgentWorkbenchService,
    start: () => service.start(),
    container,
    dispose: () => container.dispose(),
    settled: () => service.settled(),
  };
}
