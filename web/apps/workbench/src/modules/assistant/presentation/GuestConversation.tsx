import { useCallback, useEffect, useMemo, useRef, type ReactNode } from "react";
import { useSnapshot } from "valtio";
import { useService } from "@dokod/infra/di";
import { AgentConversationFlow } from "../../../shared/chat/ConversationMessages";
import { projectDokodConversation } from "../../../shared/chat/conversation";
import { AgentTimelineViewport, AgentThreadCreatorPresentationProvider, HistoryFocusBanner } from "../../../shared/chat/ChatLayout";
import { Button } from "@dokod/ui-system/components/button";
import { Spinner } from "@dokod/ui-system/components/spinner";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@dokod/ui-system/components/dialog";
import { DiscordColorBrandIcon, LarkBrandIcon, MessageSquareTextIcon, SlackBrandIcon, TelegramBrandIcon } from "@dokod/ui-system/icons/system-icons";
import { useDokodI18n, type DokodTranslateFn } from "../../../i18n";
import { WorkbenchError } from "../../../shared/WorkbenchError";
import { IAgentWorkbench, type ConversationMessage, type ThreadService } from "../../agent/contract";
import { ThreadArtifactPresentationProvider, ThreadUserInput } from "../../agent/presentation";
import type { GuestConversation, GuestParticipant, IAssistantService } from "../contract";
import { ASSISTANT_DISPLAY_NAME } from "../domain/assistantIdentity";
import { personaCatIcon } from "../domain/personaCats";
import { useCurrentPersonaCat } from "./useCurrentPersonaCat";
import { useDocumentDarkTheme } from "../../../shared/useDocumentDarkTheme";
import { projectGuestTranscript } from "../domain/guestTranscript";

function openSafeExternalUrl(rawUrl: string): void {
  if (!URL.canParse(rawUrl)) return;
  const url = new URL(rawUrl);
  if ((url.protocol === "https:" || url.protocol === "http:") && !url.username && !url.password) {
    window.open(url.href, "_blank", "noopener,noreferrer");
  }
}

function channelName(channel: string, t: DokodTranslateFn): string {
  if (channel === "feishu") return t("assistant.channels.brands.feishu");
  if (channel === "lark") return t("assistant.channels.brands.lark");
  if (channel === "slack") return t("assistant.channels.brands.slack");
  if (channel === "telegram") return t("assistant.channels.brands.telegram");
  if (channel === "discord") return t("assistant.channels.brands.discord");
  return channel;
}

function guestTitle(entry: GuestConversation, t: DokodTranslateFn): string {
  return [
    channelName(entry.channel, t),
    entry.chatName,
    t("assistant.guest.dialogTitle", { name: entry.displayName || t("assistant.guest.guestFallback") }),
  ].filter(Boolean).join(" - ");
}

function GuestPlatformIcon({ channel }: { channel: string }) {
  if (channel === "feishu" || channel === "lark") return <LarkBrandIcon size={16} aria-hidden />;
  if (channel === "telegram") return <TelegramBrandIcon size={16} aria-hidden />;
  if (channel === "discord") return <DiscordColorBrandIcon size={16} aria-hidden />;
  if (channel !== "slack") return <MessageSquareTextIcon size={16} aria-hidden />;
  return <SlackBrandIcon size={16} aria-hidden />;
}

export function GuestConversationEntry({ service, entry }: { service: IAssistantService; entry: GuestConversation }) {
  const { t } = useDokodI18n();
  const count = entry.runCount;
  const guestName = entry.displayName || t("assistant.guest.guestFallback");
  const entryText = count === undefined
    ? t("assistant.guest.entryNoCount", { name: guestName })
    : t("assistant.guest.entryWithCount", { count, name: guestName });
  return <div className="flex w-full min-w-0 justify-center">
    <Button variant="ghost" className="max-w-full min-w-0 text-[var(--text-secondary)]" onClick={() => void service.openGuestHistory(entry)}>
      <span className="truncate">{entryText}</span>
      <GuestPlatformIcon channel={entry.channel} />
      <span>{channelName(entry.channel, t)}</span>
    </Button>
  </div>;
}

export function GuestConversationDialog({ service }: { service: IAssistantService }) {
  const { t } = useDokodI18n();
  const { guestHistory } = useSnapshot(service.store);
  const thread = service.guestThread;
  return <Dialog open={!!guestHistory} onOpenChange={open => { if (!open) service.closeGuestHistory(); }}>
    {guestHistory ? <DialogContent
      showCloseButton={false}
      className="flex h-[90dvh] max-h-[52rem] flex-col gap-0 overflow-hidden bg-[var(--background-panel)] p-0 sm:max-w-5xl max-[641px]:h-[var(--dialog-viewport-height,100dvh)] max-[641px]:max-h-none max-[641px]:overflow-hidden max-[641px]:rounded-none max-[641px]:p-0"
    >
      <DialogHeader className="shrink-0 px-5 py-4 text-center">
        <DialogTitle>{guestTitle(guestHistory.entry, t)}</DialogTitle>
        <DialogDescription className="sr-only">{t("assistant.guest.readonlyDescriptionSr")}</DialogDescription>
      </DialogHeader>
      <div className="dokod-workbench dokod-assistant flex min-h-0 flex-1 flex-col">
        {guestHistory.error ? <WorkbenchError
          layout="block"
          scene="chat"
          className="min-h-0 flex-1 overflow-y-auto"
          title={t("assistant.conversation.loadFailure.conversation")}
          message={guestHistory.error}
          onRetry={() => void service.openGuestHistory(guestHistory.entry)}
        />
          : guestHistory.loading ? <p className="dokod-muted m-4 flex items-center justify-center gap-2 text-center" role="status"><Spinner size={14} /><span>{t("assistant.guest.loadingConversation")}</span></p>
          : thread ? <GuestConversationMessages service={thread} participants={guestHistory.participants} /> : null}
      </div>
      <div className="flex shrink-0 justify-center px-4 pt-3 pb-[max(12px,env(safe-area-inset-bottom))]">
        <DialogClose asChild><Button variant="secondary">{t("assistant.guest.closeConversation")}</Button></DialogClose>
      </div>
    </DialogContent> : null}
  </Dialog>;
}

function GuestConversationMessages({ service, participants: known }: { service: ThreadService; participants: readonly GuestParticipant[] }) {
  const { t, locale } = useDokodI18n();
  const state = useSnapshot(service.store);
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const darkTheme = useDocumentDarkTheme();
  const assistantAvatarUrl = personaCatIcon(useCurrentPersonaCat(), darkTheme);
  const account = useService(IAgentWorkbench).account;
  const displayRuns = state.historyFocus ? state.focusedRuns : state.conversationRuns;
  const { transcript, participants } = useMemo(() => projectGuestTranscript(state.messages, known), [locale, state.messages, known]);
  const conversation = useMemo(() => projectDokodConversation({
    thread: state.thread,
    messages: transcript,
    runs: displayRuns,
    startingRun: state.historyFocus ? null : state.startingRun,
  }), [state.thread, displayRuns, transcript, state.historyFocus, state.startingRun]);

  const locateTargetId = state.scrollTarget?.messageId ?? (state.locatingMessage ? undefined : state.historyFocus);
  const locateRevision = state.scrollTarget?.revision ?? 0;
  useEffect(() => {
    if (!locateTargetId) return;
    const frame = window.requestAnimationFrame(() => {
      const viewport = viewportRef.current;
      if (!viewport) return;
      const selector = `[data-message-id="${CSS.escape(locateTargetId)}"]`;
      viewport.querySelector<HTMLElement>(selector)?.scrollIntoView({ block: "center" });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [locateRevision, locateTargetId, state.messages.length]);

  const handleReturnToLatest = useCallback(() => {
    void service.returnToLatest().finally(() => {
      window.requestAnimationFrame(() => {
        const viewport = viewportRef.current;
        if (viewport) viewport.scrollTop = viewport.scrollHeight;
      });
    });
  }, [service]);

  const renderUserMessage = useCallback(
    (message: ConversationMessage, footer?: ReactNode) => (
      <ThreadUserInput
        message={message}
        service={service}
        onLinkClick={openSafeExternalUrl}
        footer={footer}
      />
    ),
    [service],
  );

  return <ThreadArtifactPresentationProvider service={service} allowedThreadId={state.thread?.id}>
    <AgentThreadCreatorPresentationProvider lookup={userId => {
      const sender = participants.get(userId);
      return sender ? {
        status: "ready", userId, memberPresent: true, displayName: sender.name,
        avatarTransform: false,
        avatarUrl: sender.avatarUrl || (sender.owner ? account.avatarUrl : null) || null,
      } : null;
    }}>
      <AgentTimelineViewport viewportRef={viewportRef}>
        {state.historyFocus || state.locatingMessage ? (
          <HistoryFocusBanner
            label={
              state.locatingMessage
                ? t("agent.conversation.locatingOriginal")
                : t("agent.conversation.viewingEarlier")
            }
            actionLabel={t("agent.conversation.returnToLatest")}
            onReturnToLatest={handleReturnToLatest}
          />
        ) : null}
        {state.hasMore ? <button type="button" className="dokod-load-older" disabled={state.loadingOlder} onClick={() => void service.older()}>
          {state.loadingOlder ? t("assistant.guest.loadingOlder") : state.olderError ? t("assistant.guest.retryLoadOlder") : t("assistant.guest.loadOlder")}
        </button> : null}
        {state.olderError ? <WorkbenchError layout="compact" scene="chat" className="px-4 py-2" message={state.olderError} /> : null}
        {state.error ? <WorkbenchError scene="chat" className="px-4 py-2" message={state.error} /> : null}
        <AgentConversationFlow
          conversation={conversation}
          historyFocused={Boolean(state.historyFocus)}
          loadMessageBody={(id, version) => service.loadMessageBody(id, version)}
          isLoading={state.phase === "loading"}
          loadingLabel={t("assistant.guest.loadingConversationLabel")}
          empty={<p className="dokod-muted">{t("assistant.guest.emptyMessages")}</p>}
          assistantVoice
          timeSeparators
          hideSettledRunDuration
          renderUserMessage={renderUserMessage}
          userMessageSeatsFooter
          participantPresentation={{ enabled: true, status: "ready", user: { name: t("assistant.guest.guestFallback") }, agent: { name: ASSISTANT_DISPLAY_NAME, avatarUrl: assistantAvatarUrl, statusHidden: true } }}
          onLinkAction={action => {
            if (action.type === "open-url") {
              openSafeExternalUrl(action.url);
              return;
            }
            if (action.type === "open-custom-mention" && action.kind === "web-preview") {
              if (!URL.canParse(action.href)) return;
              const parsed = new URL(action.href);
              const target = parsed.searchParams.get("url");
              if (target) openSafeExternalUrl(target);
            }
          }}
          labels={{
            toolCallsLabel: count => t("assistant.conversation.toolCalls", { count }),
            thinkingLabel: t("assistant.conversation.thinking"),
            processing: t("assistant.conversation.processing"),
            reasoningProcessing: t("assistant.conversation.processing"),
          }}
        />
      </AgentTimelineViewport>
    </AgentThreadCreatorPresentationProvider>
  </ThreadArtifactPresentationProvider>;
}
