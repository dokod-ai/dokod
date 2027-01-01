import { Suspense, useEffect, useMemo, useRef, type ReactNode } from "react";
import { useSnapshot } from "valtio";
import { useService } from "@dokod/infra/di";
import { ensureI18nNamespaces, useDokodI18n } from "../../../i18n";
import { preloadableLazy } from "../../../shared/preloadableLazy";
import { OverlayErrorBoundary } from "../../../shared/SurfaceErrorBoundary";
import type { PromptConnectorMention } from "../../../shared/chat/PromptEditor";
import { ComposerHostedConnectorsProvider } from "../../agent/presentation/composerExtensionMentions";
import type { FeishuIntegrations } from "../../computers/contract";
import {
  IAssistantService,
  type IAssistantService as AssistantService,
} from "../contract";

import type { ChannelReadinessActions } from "./ChannelReadinessNotice";

const registrationDialog = preloadableLazy(async () => {
  const [{ RegistrationDialog }] = await Promise.all([
    import("./RegistrationDialog"),
    ensureI18nNamespaces(["assistantSettings"]),
  ]);
  return { default: RegistrationDialog };
});
const feishuResourcesDialog = preloadableLazy(async () => {
  const [{ FeishuResourcesDialog }] = await Promise.all([
    import("./FeishuResourcesDialog"),
    ensureI18nNamespaces(["assistantSettings"]),
  ]);
  return { default: FeishuResourcesDialog };
});

export function preloadRegistrationDialog(): Promise<void> {
  return registrationDialog.preload();
}

export function preloadFeishuResourcesDialog(): Promise<void> {
  return feishuResourcesDialog.preload();
}

export function AssistantFeishuDialogs({
  readiness,
}: {
  readiness?: ChannelReadinessActions;
} = {}) {
  const service = useService(IAssistantService);
  const registration = useSnapshot(service.registration.store);
  const feishuResources = useSnapshot(service.feishuResources.store);
  if (!registration.open && !feishuResources.open) return null;
  return (
    <OverlayErrorBoundary
      open
      onDismiss={() => {
        service.registration.close();
        service.feishuResources.close();
      }}
    >
      <Suspense fallback={null}>
        {registration.open ? (
          <registrationDialog.Component
            service={service.registration}
            readiness={readiness}
          />
        ) : null}
        {feishuResources.open ? (
          <feishuResourcesDialog.Component
            service={service.feishuResources}
            assistantService={service}
          />
        ) : null}
      </Suspense>
    </OverlayErrorBoundary>
  );
}

export function AssistantHostedConnectorsProvider({
  service,
  onEnsureService,
  children,
}: {
  service: AssistantService | null;
  onEnsureService?: () => AssistantService;
  children: ReactNode;
}) {
  if (!service) {
    return (
      <LazyAssistantHostedConnectorsProvider onEnsureService={onEnsureService}>
        {children}
      </LazyAssistantHostedConnectorsProvider>
    );
  }
  return (
    <BoundAssistantHostedConnectorsProvider service={service}>
      {children}
    </BoundAssistantHostedConnectorsProvider>
  );
}

function LazyAssistantHostedConnectorsProvider({
  onEnsureService,
  children,
}: {
  onEnsureService?: () => AssistantService;
  children: ReactNode;
}) {
  const value = useMemo(
    () => ({
      connectors: [] as PromptConnectorMention[],
      loading: false,
      onOpen: () => {
        const svc = onEnsureService?.();
        if (svc && !svc.store.agent && svc.store.phase !== "loading") {
          void svc.refreshBindings();
        }
      },
      onRefresh: () => {
        const svc = onEnsureService?.();
        if (svc) void svc.refreshBindings();
      },
    }),
    [onEnsureService],
  );
  return (
    <ComposerHostedConnectorsProvider value={value}>
      {children}
    </ComposerHostedConnectorsProvider>
  );
}

function BoundAssistantHostedConnectorsProvider({
  service,
  children,
}: {
  service: AssistantService;
  children: ReactNode;
}) {
  const { t } = useDokodI18n();
  const state = useSnapshot(service.store);
  const bindings = state.agent?.bindings;
  const feishuBinding = (() => {
    if (!bindings) return null;
    const matches = bindings.filter((b) => b.brand === "feishu");
    return matches.find((b) => b.resourceStatus === "connected") ?? matches[0] ?? null;
  })();
  const larkBinding = (() => {
    if (!bindings) return null;
    const matches = bindings.filter((b) => b.brand === "lark");
    return matches.find((b) => b.resourceStatus === "connected") ?? matches[0] ?? null;
  })();

  const feishuConnected = Boolean(feishuBinding);
  const feishuConnectionId = feishuBinding?.connectionId ?? "";
  const feishuResourceStatus = feishuBinding?.resourceStatus ?? "";
  const feishuDisplayName = feishuBinding?.displayName ?? "";
  const larkConnected = Boolean(larkBinding);
  const larkConnectionId = larkBinding?.connectionId ?? "";
  const larkResourceStatus = larkBinding?.resourceStatus ?? "";
  const larkDisplayName = larkBinding?.displayName ?? "";
  const loading = state.phase === "loading" && !state.agent;

  const value = useMemo(() => {
    const connectors: PromptConnectorMention[] = [];
    if (feishuConnected) {
      const needsAuth = feishuResourceStatus !== "connected";
      connectors.push({
        kind: "connector",
        id: "feishu",
        name: t("agent.mentions.feishuName"),
        href: "mention://connector/feishu",
        sourceKind: "connector",
        brandIcon: "lark",
        description: feishuDisplayName || t("agent.mentions.feishuDescription"),
        statusLabel: needsAuth
          ? t("agent.mentions.connectorPendingAuth")
          : t("agent.mentions.connectorConnected"),
        searchKeywords: "feishu 飞书 lark 文档 表格 知识库 日历 消息",
        onAuthorize: needsAuth
          ? () => {
              if (feishuConnectionId) {
                service.feishuResources.open(feishuConnectionId, "feishu");
              } else {
                service.registration.open("feishu");
              }
            }
          : undefined,
      });
    }
    if (larkConnected) {
      const needsAuth = larkResourceStatus !== "connected";
      connectors.push({
        kind: "connector",
        id: "lark",
        name: "Lark",
        href: "mention://connector/lark",
        sourceKind: "connector",
        brandIcon: "lark",
        description: larkDisplayName || t("agent.mentions.larkDescription"),
        statusLabel: needsAuth
          ? t("agent.mentions.connectorPendingAuth")
          : t("agent.mentions.connectorConnected"),
        searchKeywords: "lark feishu 飞书 docs sheets wiki calendar messages",
        onAuthorize: needsAuth
          ? () => {
              if (larkConnectionId) {
                service.feishuResources.open(larkConnectionId, "lark");
              } else {
                service.registration.open("lark");
              }
            }
          : undefined,
      });
    }
    return {
      connectors,
      loading,
      onOpen: () => {
        if (!service.store.agent && service.store.phase !== "loading") {
          void service.refreshBindings();
        }
      },
      onRefresh: () => {
        void service.refreshBindings();
      },
    };
  }, [
    feishuConnected,
    feishuConnectionId,
    feishuDisplayName,
    feishuResourceStatus,
    larkConnected,
    larkConnectionId,
    larkDisplayName,
    larkResourceStatus,
    loading,
    service,
    t,
  ]);

  return (
    <ComposerHostedConnectorsProvider value={value}>
      {children}
    </ComposerHostedConnectorsProvider>
  );
}

export function AssistantFeishuIntegrationsProvider({
  onOpen,
  eagerRead = true,
  children,
}: {
  onOpen(): Promise<boolean>;
  /**
   * When false (e.g. background dialog host on Home before AssistantPage boots),
   * wait for Home bootstrap rather than racing a separate bindings request.
   */
  eagerRead?: boolean;
  children: (integrations: FeishuIntegrations) => ReactNode;
}) {
  const service = useService(IAssistantService);
  const state = useSnapshot(service.store);
  const onOpenRef = useRef(onOpen);
  onOpenRef.current = onOpen;

  useEffect(() => {
    if (eagerRead && (service.store.phase === "failed" || !service.store.agent)) {
      void service.refreshBindings();
    }
    void preloadRegistrationDialog().catch(() => undefined);
    void preloadFeishuResourcesDialog().catch(() => undefined);
  }, [eagerRead, service]);

  const bindings = state.agent?.bindings;
  const feishuBinding = (() => {
    if (!bindings) return null;
    const matches = bindings.filter((b) => b.brand === "feishu");
    return matches.find((b) => b.resourceStatus === "connected") ?? matches[0] ?? null;
  })();
  const larkBinding = (() => {
    if (!bindings) return null;
    const matches = bindings.filter((b) => b.brand === "lark");
    return matches.find((b) => b.resourceStatus === "connected") ?? matches[0] ?? null;
  })();

  const loading = state.phase === "loading";
  const error = state.error;
  const feishuConnected = Boolean(feishuBinding);
  const feishuConnectionId = feishuBinding?.connectionId ?? "";
  const feishuResourceStatus = feishuBinding?.resourceStatus ?? "";
  const feishuDisplayName = feishuBinding?.displayName ?? "";
  const larkConnected = Boolean(larkBinding);
  const larkConnectionId = larkBinding?.connectionId ?? "";
  const larkResourceStatus = larkBinding?.resourceStatus ?? "";
  const larkDisplayName = larkBinding?.displayName ?? "";

  const integrations = useMemo(() => {
    const makeBrand = (
      brand: "feishu" | "lark",
      connected: boolean,
      connectionId: string,
      resourceStatus: string,
      displayName: string,
    ) => ({
      connected,
      resourceStatus,
      displayName,
      onConnect: async () => {
        if (!(await onOpenRef.current())) return;
        service.registration.open(brand);
      },
      onManageResources: async () => {
        if (!connectionId) {
          if (!(await onOpenRef.current())) return;
          service.registration.open(brand);
          return;
        }
        if (!(await onOpenRef.current())) return;
        service.feishuResources.open(connectionId, brand);
      },
    });
    return {
      loading,
      error,
      onRetry: () => void service.refreshBindings(),
      feishu: makeBrand(
        "feishu",
        feishuConnected,
        feishuConnectionId,
        feishuResourceStatus,
        feishuDisplayName,
      ),
      lark: makeBrand(
        "lark",
        larkConnected,
        larkConnectionId,
        larkResourceStatus,
        larkDisplayName,
      ),
    };
  }, [
    service,
    loading,
    error,
    feishuConnected,
    feishuConnectionId,
    feishuDisplayName,
    feishuResourceStatus,
    larkConnected,
    larkConnectionId,
    larkDisplayName,
    larkResourceStatus,
  ]);

  return <>{children(integrations)}</>;
}
