import type { DokodClient } from "@dokod/sdk";
import { ServiceOwnership, type ServiceRegistry } from "@dokod/infra/di";
import {
  IAssistantAgentPreference,
  IAssistantDocuments,
  IAssistantInbox,
  IAssistantInboxSettings,
  IAssistantLocale,
  IAssistantPersonas,
  IAssistantProactiveSuggestions,
  IAssistantPromptDebug,
  IAssistantPullRequestStatuses,
  IAssistantRouterProfile,
  IAssistantTimeZone,
  ILocalGitDiffDrawer,
  IComputerPreference,
  IPullRequestViewerService,
} from "./contract";
import {
  getDokodLocale,
  persistDokodLocale,
  readStoredDokodLocale,
  setDokodLocale,
  subscribeDokodLocale,
} from "../../i18n";
import { AssistantAgentPreferenceService } from "./application/agent-preference-service";
import { AssistantDocumentsService } from "./application/documents-service";
import { InboxService } from "./application/inbox-service";
import { InboxSettingsService } from "./application/inbox-settings-service";
import { LocalGitDiffService } from "./application/local-git-diff-service";
import { AssistantLocaleService } from "./application/locale-service";
import { AssistantPersonasService } from "./application/personas-service";
import { AssistantProactiveSuggestionsService } from "./application/proactive-suggestions-service";
import { PromptDebugService } from "./application/prompt-debug-service";
import { PullRequestStatusService } from "./application/pull-request-status-service";
import { PullRequestViewerService } from "./application/pull-request-viewer-service";
import { AssistantRouterProfileService } from "./application/router-profile-service";
import { AssistantTimeZoneService } from "./application/time-zone-service";
import { ComputerPreferenceService } from "./application/computer-preference-service";
import { createBrowserAgreedLocale } from "./infrastructure/web/agreed-locale";
import { observePageForeground } from "./infrastructure/web/page-foreground";
import { createWebAssistantDocumentsApi } from "./infrastructure/web/documents-api";

/** Document drafts outlive the Router/page scope and retire only with the account. */
export function registerAssistantDocumentServices(
  registry: ServiceRegistry,
  dokod: DokodClient,
  accountId = "",
): void {
  registry.registerInstance(
    IComputerPreference,
    new ComputerPreferenceService(dokod.assistant),
    { ownership: ServiceOwnership.Owned },
  );
  const pullRequestStatuses = new PullRequestStatusService(dokod.gitHubConnection);
  registry.registerInstance(IAssistantPullRequestStatuses, pullRequestStatuses, {
    ownership: ServiceOwnership.Owned,
  });
  const pullRequestViewer = new PullRequestViewerService(dokod.inbox, {
    markInboxItemRead: (itemId) => {
      void inbox.markRead(itemId);
    },
  });
  const inbox = new InboxService(dokod.inbox, pullRequestViewer, accountId, dokod.thread);
  inbox.onPullRequestObserved((pr, options) => {
    pullRequestStatuses.recordPullRequest(pr, options);
    pullRequestViewer.reconcilePullRequestDetail(pr);
  });
  inbox.onPullRequestsRemovedFromList((refKeys) => {
    pullRequestViewer.reconcileRemovedPullRequests(refKeys);
  });
  pullRequestViewer.onPullRequestObserved((pr, options) => {
    pullRequestStatuses.recordPullRequest(pr, options);
    if (options?.item) inbox.applyPullRequestItem(options.item);
  });
  registry.registerInstance(IAssistantInbox, inbox, {
    ownership: ServiceOwnership.Owned,
  });
  registry.registerInstance(IPullRequestViewerService, pullRequestViewer, {
    ownership: ServiceOwnership.Owned,
  });
  registry.registerInstance(
    ILocalGitDiffDrawer,
    new LocalGitDiffService({
      getComputer: (computerId, signal) => dokod.computer.get(computerId, signal),
      changes: (computerId, path, signal) =>
        dokod.workspace.changes(computerId, path, signal),
      diff: (computerId, path, file, signal) =>
        dokod.workspace.diff(computerId, path, file, signal),
      prepareFiles: (computerId, signal) =>
        dokod.workspace.prepareFiles(computerId, signal),
    }),
    { ownership: ServiceOwnership.Owned },
  );
  const inboxSettings = new InboxSettingsService(dokod.inbox, dokod.memory, inbox);
  const documents = new AssistantDocumentsService(createWebAssistantDocumentsApi(dokod.memory));
  // Keep Inbox denoise rules and auto-rescore synced at the persistent service layer
  // so background completion, reconnect sync, and Undo work even if the modal is closed.
  documents.onMemoryScopeChanged((scope) => {
    if (scope !== "denoise") return;
    void inboxSettings.loadRules();
    inboxSettings.triggerDenoiseRescore();
  });
  registry.registerInstance(IAssistantInboxSettings, inboxSettings, {
    ownership: ServiceOwnership.Owned,
  });
  registry.registerInstance(
    IAssistantPromptDebug,
    new PromptDebugService(dokod.assistant.promptDebug),
    { ownership: ServiceOwnership.Owned },
  );
  registry.registerInstance(
    IAssistantProactiveSuggestions,
    new AssistantProactiveSuggestionsService(dokod.assistant),
    { ownership: ServiceOwnership.Owned },
  );
  registry.registerInstance(IAssistantDocuments, documents, {
    ownership: ServiceOwnership.Owned,
  });
  const reportedBrowserTimeZoneKey = `dokod.assistant.reportedBrowserTimeZone:${accountId}`;
  const reportedBrowserTimeZone = accountId
    ? {
        read() {
          try {
            return localStorage.getItem(reportedBrowserTimeZoneKey);
          } catch {
            return null;
          }
        },
        write(timeZone: string) {
          try {
            localStorage.setItem(reportedBrowserTimeZoneKey, timeZone);
          } catch {
            // Storage is optional; the live settings still govern this account scope.
          }
        },
      }
    : undefined;
  registry.registerInstance(
    IAssistantTimeZone,
    new AssistantTimeZoneService(dokod.assistant.timeZone, reportedBrowserTimeZone),
    { ownership: ServiceOwnership.Owned },
  );
  const personas = new AssistantPersonasService(dokod.assistant.personas);
  registry.registerInstance(
    IAssistantLocale,
    new AssistantLocaleService({
      api: dokod.assistant.locale,
      ui: {
        current: getDokodLocale,
        stored: readStoredDokodLocale,
        show: setDokodLocale,
        keep: persistDokodLocale,
        onShown: subscribeDokodLocale,
      },
      agreed: createBrowserAgreedLocale(accountId),
      // Home asks sooner, once its content is in; this covers the other pages.
      onForeground: (returned) => observePageForeground(4_000, returned),
      changed: () => void personas.localeChanged(),
    }),
    { ownership: ServiceOwnership.Owned },
  );
  registry.registerInstance(
    IAssistantAgentPreference,
    new AssistantAgentPreferenceService(dokod.assistant.agentPreference),
    { ownership: ServiceOwnership.Owned },
  );
  registry.registerInstance(
    IAssistantPersonas,
    personas,
    { ownership: ServiceOwnership.Owned },
  );
  registry.registerInstance(
    IAssistantRouterProfile,
    new AssistantRouterProfileService(dokod.assistant.routerProfile),
    { ownership: ServiceOwnership.Owned },
  );
}
