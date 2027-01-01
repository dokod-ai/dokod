import { useCallback, useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import { dequal } from "dequal";
import { snapshot, subscribe } from "valtio";
import { useService } from "@dokod/infra/di";
import { subscribeStoreFields } from "../../../shared/valtioFieldSubscribe";
import { useVisibleSnapshot } from "../../../shared/useVisibleSnapshot";
import { IConnectorGuidance } from "../../computers/contract";
import { IBrowserSignIns } from "../../browser/contract";
import { ICustomMCP } from "../../custom-mcp/contract";
import { IEnvironmentVariable } from "../../environment-variables/contract";
import { IAssistantService, type AssistantSnapshot, type PendingSetupRequest } from "../contract";
import {
  selectNeedsYouItems,
  setupRequestKey,
  type NeedsYouItem,
  type NeedsYouRouterPendingGroup,
} from "../domain/needsYouItems";

const EMPTY_STRING_SET: ReadonlySet<string> = new Set();

function collectSetupRequests(
  groups: readonly NeedsYouRouterPendingGroup[],
): readonly PendingSetupRequest[] {
  const out: PendingSetupRequest[] = [];
  for (const group of groups) {
    if (!group.pendingSetupRequests?.length) continue;
    for (const req of group.pendingSetupRequests) {
      out.push(req);
    }
  }
  return out;
}

type ConversationPendingItems = Pick<AssistantSnapshot, "pendingQuestions" | "pendingSetupRequests"> & {
  readonly routerConversationId: string;
};

/** The account refresh replaces both lists, including items for unchanged conversations. */
export function useConversationPendingItems(routerConversationId: string, visible: boolean) {
  const { store } = useService(IAssistantService);
  const last = useRef<{
    questions: AssistantSnapshot["pendingQuestions"];
    requests: AssistantSnapshot["pendingSetupRequests"];
    items: ConversationPendingItems;
  } | null>(null);
  const listen = useCallback(
    (onChange: () => void) => visible
      ? subscribeStoreFields(store, ["pendingQuestions", "pendingSetupRequests"], onChange)
      : () => {},
    [store, visible],
  );
  const read = () => {
    const previous = last.current;
    const { pendingQuestions, pendingSetupRequests } = snapshot(store);
    if (
      previous?.items.routerConversationId === routerConversationId &&
      (!visible || (previous.questions === pendingQuestions && previous.requests === pendingSetupRequests))
    ) return previous.items;
    const next = {
      routerConversationId,
      pendingQuestions: pendingQuestions.filter(q => q.routerConversationId === routerConversationId),
      pendingSetupRequests: pendingSetupRequests.filter(r => r.routerConversationId === routerConversationId),
    };
    const items = previous && dequal(previous.items, next) ? previous.items : next;
    last.current = { questions: pendingQuestions, requests: pendingSetupRequests, items };
    return items;
  };
  return useSyncExternalStore(listen, read, read);
}

/**
 * Single client-side derivation hook for "Needs you" items, shared between the
 * right-rail `AssistantNeedsYouSection` (all loaded Router conversations) and
 * the main Router conversation's needs-you pill (scoped
 * to `routerConversationId`).
 *
 * Reconciles authoritative cross-page server facts (`pendingQuestions` and
 * `pendingSetupRequests`) against live in-page setup store state so completing
 * or cancelling an inline card clears the item immediately, and refreshes stale
 * inline cards when another tab settles a previously pending setup request.
 */
export function useNeedsYouItems(options: {
  readonly visible: boolean;
  readonly conversation?: ConversationPendingItems;
}): readonly NeedsYouItem[] {
  const { visible, conversation } = options;
  const routerConversationId = conversation?.routerConversationId;
  const assistant = useService(IAssistantService);
  const environmentVariableService = useService(IEnvironmentVariable);
  const customMCPService = useService(ICustomMCP);
  const connectorGuidance = useService(IConnectorGuidance);
  const browserSignIns = useService(IBrowserSignIns);
  const assistantState = useVisibleSnapshot(assistant.store, visible);

  const allQuestions = conversation?.pendingQuestions ?? assistantState.pendingQuestions;
  const allSetupRequests = conversation?.pendingSetupRequests ?? assistantState.pendingSetupRequests;
  const routerGroups = useMemo<readonly NeedsYouRouterPendingGroup[]>(() => {
    const views = assistantState.routerViews;

    if (routerConversationId) {
      const view = views[routerConversationId];
      return [
        {
          routerConversationId,
          pendingQuestions: allQuestions,
          pendingSetupRequests: allSetupRequests,
          locallyAnsweredReplyIds: Object.keys(
            assistantState.locallyAnsweredQuestions[routerConversationId] ?? {},
          ),
          handoffs: view?.handoffs,
          runLinks: view?.runLinks,
        },
      ];
    }

    const questionsByRouter = new Map<string, import("../contract").RouterReply[]>();
    const setupByRouter = new Map<string, PendingSetupRequest[]>();
    const convIds = new Set<string>();
    for (const q of allQuestions) {
      if (!q.routerConversationId) continue;
      convIds.add(q.routerConversationId);
      const list = questionsByRouter.get(q.routerConversationId) ?? [];
      list.push(q);
      questionsByRouter.set(q.routerConversationId, list);
    }
    for (const req of allSetupRequests) {
      if (!req.routerConversationId) continue;
      convIds.add(req.routerConversationId);
      const list = setupByRouter.get(req.routerConversationId) ?? [];
      list.push(req);
      setupByRouter.set(req.routerConversationId, list);
    }

    const groups: NeedsYouRouterPendingGroup[] = [];
    for (const convId of convIds) {
      const view = views[convId];
      groups.push({
        routerConversationId: convId,
        pendingQuestions: questionsByRouter.get(convId) ?? [],
        pendingSetupRequests: setupByRouter.get(convId) ?? [],
        locallyAnsweredReplyIds: Object.keys(
          assistantState.locallyAnsweredQuestions[convId] ?? {},
        ),
        handoffs: view?.handoffs,
        runLinks: view?.runLinks,
      });
    }
    return groups;
  }, [
    assistantState.locallyAnsweredQuestions,
    allQuestions,
    allSetupRequests,
    assistantState.routerViews,
    routerConversationId,
  ]);

  const directSetupRequests = useMemo<readonly PendingSetupRequest[]>(() => {
    if (routerConversationId) return [];
    return allSetupRequests.filter(
      (req) => !req.routerConversationId && Boolean(req.sourceThreadId),
    );
  }, [allSetupRequests, routerConversationId]);

  const trackedSetupRequests = useMemo(
    () => [...collectSetupRequests(routerGroups), ...directSetupRequests],
    [directSetupRequests, routerGroups],
  );

  // Cross-tab reconciliation: when a previously pending setup request drops off
  // the authoritative account-wide server list, refresh any locally cached
  // pending form so inline cards reflect the external cancel/save/expiry.
  const prevPendingByKeyRef = useRef<Map<string, PendingSetupRequest>>(new Map());
  useEffect(() => {
    const currentByKey = new Map<string, PendingSetupRequest>();
    for (const req of trackedSetupRequests) {
      if (req.requestId) {
        currentByKey.set(setupRequestKey(req.kind, req.requestId), req);
      }
    }
    if (visible) {
      for (const [key, prevReq] of prevPendingByKeyRef.current) {
        if (currentByKey.has(key)) continue;
        if (prevReq.kind === "environment_variable") {
          const form = environmentVariableService.store.forms[prevReq.requestId];
          if (form && !form.pending && form.request.state === "pending") {
            void environmentVariableService.refreshRequest(prevReq.requestId);
          }
        } else if (prevReq.kind === "custom_mcp") {
          const form = customMCPService.store.forms[prevReq.requestId];
          const isConnected =
            form && form.request.serverStatus === "connected" && form.request.serverEnabled;
          if (
            form &&
            !form.pending &&
            (form.request.state === "pending" ||
              (form.request.state === "approved" && !isConnected))
          ) {
            void customMCPService.refreshRequest(prevReq.requestId);
          }
        } else if (prevReq.kind === "connector") {
          const detail = connectorGuidance.store.requests[prevReq.requestId];
          if (detail && detail.state === "pending") {
            void connectorGuidance.refreshRequest(prevReq.requestId);
          }
        } else if (browserSignIns.store.requests[prevReq.requestId]?.state === "pending") {
          void browserSignIns.refreshRequest(prevReq.requestId);
        }
      }
    }
    prevPendingByKeyRef.current = currentByKey;
  }, [
    browserSignIns,
    connectorGuidance,
    customMCPService,
    environmentVariableService,
    trackedSetupRequests,
    visible,
  ]);

  const subscribeSetupStores = useCallback(
    (onStoreChange: () => void) => {
      if (!visible || trackedSetupRequests.length === 0) return () => {};
      const unsubscribers: (() => void)[] = [];
      if (trackedSetupRequests.some((r) => r.kind === "environment_variable")) {
        unsubscribers.push(subscribe(environmentVariableService.store.forms, onStoreChange));
      }
      if (trackedSetupRequests.some((r) => r.kind === "custom_mcp")) {
        unsubscribers.push(subscribe(customMCPService.store.forms, onStoreChange));
      }
      if (trackedSetupRequests.some((r) => r.kind === "connector")) {
        unsubscribers.push(subscribe(connectorGuidance.store.requests, onStoreChange));
      }
      if (trackedSetupRequests.some((r) => r.kind === "browser_sign_in")) {
        unsubscribers.push(subscribe(browserSignIns.store.requests, onStoreChange));
      }
      return () => {
        for (const unsub of unsubscribers) unsub();
      };
    },
    [browserSignIns, connectorGuidance, customMCPService, environmentVariableService, trackedSetupRequests, visible],
  );

  const getSettledSetupSignature = useCallback(() => {
    if (trackedSetupRequests.length === 0) return "";
    const settled: string[] = [];
    for (const req of trackedSetupRequests) {
      let isSettled = false;
      if (req.kind === "environment_variable") {
        const form = environmentVariableService.store.forms[req.requestId];
        isSettled = Boolean(form && form.request.state !== "pending");
      } else if (req.kind === "custom_mcp") {
        const form = customMCPService.store.forms[req.requestId];
        const isConnected =
          form && form.request.serverStatus === "connected" && form.request.serverEnabled;
        isSettled = Boolean(
          form &&
            form.request.state !== "pending" &&
            !(form.request.state === "approved" && (form.waitingAuth || !isConnected)),
        );
      } else if (req.kind === "browser_sign_in") {
        const request = browserSignIns.store.requests[req.requestId];
        isSettled = Boolean(request && request.state !== "pending");
      } else {
        const detail = connectorGuidance.store.requests[req.requestId];
        isSettled = Boolean(detail && detail.state !== "pending");
      }
      if (isSettled) {
        settled.push(setupRequestKey(req.kind, req.requestId));
      }
    }
    return settled.length > 0 ? settled.join("\0") : "";
  }, [browserSignIns, connectorGuidance, customMCPService, environmentVariableService, trackedSetupRequests]);

  const settledSignature = useSyncExternalStore(
    subscribeSetupStores,
    getSettledSetupSignature,
    getSettledSetupSignature,
  );

  const locallySettledSetupKeys = useMemo(
    () => (settledSignature ? new Set(settledSignature.split("\0")) : EMPTY_STRING_SET),
    [settledSignature],
  );

  return useMemo(
    () =>
      selectNeedsYouItems({
        routerGroups,
        directSetupRequests,
        locallySettledSetupKeys,
      }),
    [directSetupRequests, locallySettledSetupKeys, routerGroups],
  );
}
