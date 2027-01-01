import { useCallback, type RefObject } from "react";
import { useService } from "@dokod/infra/di";
import { playUiSound } from "@dokod/ui-system/sound";
import type { DokodTranslateFn } from "../../../i18n";
import { useVisibleSnapshot } from "../../../shared/useVisibleSnapshot";
import { IBrowserSignIns } from "../../browser/contract";
import { IConnectorGuidance } from "../../computers/contract";
import { ICustomMCP } from "../../custom-mcp/contract";
import { IEnvironmentVariable } from "../../environment-variables/contract";
import { IAssistantService } from "../contract";
import {
  buildNeedsYouItemQuote,
  formatNeedsYouItemTitle,
  type NeedsYouItem,
} from "../domain/needsYouItems";

interface HomeTaskNeedsYouActionsOptions {
  /** The rows on screen by row key. The panel owns the ref and updates it on every render. */
  readonly needsYouByKeyRef: RefObject<ReadonlyMap<string, NeedsYouItem>>;
  readonly visible: boolean;
  readonly onLocateNeedsYouItem: (item: NeedsYouItem, options?: { readonly customAnswer?: boolean }) => void;
  readonly t: DokodTranslateFn;
}

/** What a Needs You row and its peek card can do: quote, locate, answer and dismiss. */
export function useHomeTaskNeedsYouActions({
  needsYouByKeyRef,
  visible,
  onLocateNeedsYouItem,
  t,
}: HomeTaskNeedsYouActionsOptions) {
  const assistant = useService(IAssistantService);
  const environmentVariableService = useService(IEnvironmentVariable);
  const connectorGuidance = useService(IConnectorGuidance);
  const customMCPService = useService(ICustomMCP);
  const browserSignIns = useService(IBrowserSignIns);
  const { dismissingQuestionReplyIds } = useVisibleSnapshot(assistant.store, visible);
  const envDismissingIds = useVisibleSnapshot(environmentVariableService.store, visible).dismissingIds;
  const connectorDismissingIds = useVisibleSnapshot(connectorGuidance.store, visible).dismissingRequestIds;
  const customMCPDismissingIds = useVisibleSnapshot(customMCPService.store, visible).dismissingRequestIds;
  const signInAnsweringIds = useVisibleSnapshot(browserSignIns.store, visible).answeringIds;
  const handleQuoteNeedsYou = useCallback(
    (key: string) => {
      const item = needsYouByKeyRef.current.get(key);
      if (!item) return;
      if (item.kind === "question" || !item.routerConversationId) {
        playUiSound("tick");
        onLocateNeedsYouItem(item);
        return;
      }
      const quote = buildNeedsYouItemQuote(item, formatNeedsYouItemTitle(item, t));
      if (!quote) return;
      playUiSound("tick");
      assistant.stageMention(quote);
    },
    [assistant, onLocateNeedsYouItem, t],
  );
  const needsYouHandoffMention = useCallback(
    (key: string) => {
      const item = needsYouByKeyRef.current.get(key);
      return item ? buildNeedsYouItemQuote(item, formatNeedsYouItemTitle(item, t)) : "";
    },
    [t],
  );
  const handleLocateNeedsYou = useCallback(
    (key: string) => {
      const item = needsYouByKeyRef.current.get(key);
      if (item) onLocateNeedsYouItem(item);
    },
    [onLocateNeedsYouItem],
  );
  const handleAnswerNeedsYou = useCallback(
    (key: string, optionId: string) => {
      const item = needsYouByKeyRef.current.get(key);
      if (item?.kind !== "question") return;
      playUiSound("tick");
      void assistant.answerPendingQuestion(item.routerConversationId, item.replyId, optionId);
    },
    [assistant],
  );
  const handleAnswerNeedsYouInConversation = useCallback(
    (key: string) => {
      const item = needsYouByKeyRef.current.get(key);
      if (!item) return;
      playUiSound("tick");
      onLocateNeedsYouItem(item, { customAnswer: true });
    },
    [onLocateNeedsYouItem],
  );
  const isNeedsYouDismissing = useCallback(
    (item: NeedsYouItem): boolean => {
      if (item.kind === "question") {
        return Boolean(dismissingQuestionReplyIds[item.replyId]);
      }
      if (item.setupKind === "environment_variable") {
        return Boolean(envDismissingIds[item.requestId]);
      }
      if (item.setupKind === "connector") {
        return Boolean(connectorDismissingIds[item.requestId]);
      }
      if (item.setupKind === "browser_sign_in") {
        return Boolean(signInAnsweringIds[item.requestId]);
      }
      return Boolean(customMCPDismissingIds[item.requestId]);
    },
    [
      dismissingQuestionReplyIds,
      connectorDismissingIds,
      customMCPDismissingIds,
      envDismissingIds,
      signInAnsweringIds,
    ],
  );
  const handleDismissNeedsYou = useCallback(
    (key: string) => {
      const item = needsYouByKeyRef.current.get(key);
      if (!item || !item.dismissible) return;
      playUiSound("tick");
      if (item.kind === "question") {
        void assistant.dismissQuestion(item.replyId, {
          routerConversationId: item.routerConversationId,
        });
        return;
      }
      const { setupKind, requestId } = item;
      const run =
        setupKind === "environment_variable"
          ? environmentVariableService.dismiss(requestId)
          : setupKind === "connector"
            ? connectorGuidance.dismissRequest(requestId)
            : setupKind === "browser_sign_in"
              ? browserSignIns.answer(requestId, "declined")
              : customMCPService.dismissRequest(requestId);
      void run.then((settled) => {
        if (settled) {
          assistant.markPendingSetupRequestSettled?.(setupKind, requestId);
        }
      });
    },
    [assistant, browserSignIns, connectorGuidance, customMCPService, environmentVariableService],
  );

  return {
    handleQuoteNeedsYou,
    needsYouHandoffMention,
    handleLocateNeedsYou,
    handleAnswerNeedsYou,
    handleAnswerNeedsYouInConversation,
    isNeedsYouDismissing,
    handleDismissNeedsYou,
  };
}
