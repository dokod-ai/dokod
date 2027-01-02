import "./assistantSettingsSurface.css";
import { Suspense, useCallback, useEffect, useMemo, useRef, useState, type ComponentType } from "react";
import { subscribe, useSnapshot } from "valtio";
import { useService } from "@dokod/infra/di";
import { Avatar } from "@dokod/ui-system/components/avatar";
import { Badge } from "@dokod/ui-system/components/badge";
import { RollingText } from "@dokod/ui-system/components/rolling-number";
import { Button } from "@dokod/ui-system/components/button";
import { ConfirmationDialog } from "@dokod/ui-system/components/confirmation-dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@dokod/ui-system/components/dropdown-menu";
import { PageHeader } from "@dokod/ui-system/components/page-header";
import { toast } from "@dokod/ui-system/components/sonner";
import { StatusBadge } from "@dokod/ui-system/components/status-badge";
import { StatusDot } from "@dokod/ui-system/components/status-dot";
import {
  AddIcon,
  DiscordColorBrandIcon,
  LarkBrandIcon,
  LineBrandIcon,
  MicrosoftTeamsBrandIcon,
  MoreHorizontalIcon,
  SlackBrandIcon,
  TelegramBrandIcon,
} from "@dokod/ui-system/icons/system-icons";
import type { IconProps } from "@dokod/ui-system/icons/types";
import { useDokodI18n, type DokodTranslateFn } from "../../../i18n";
import { ErrorStateAction, WorkbenchError } from "../../../shared/WorkbenchError";
import { cloudComputerAccessStore } from "../../../shared/cloudComputerAccess";
import { isDesktopShell } from "../../../shared/desktopShell";
import { useSurfaceBootReady } from "../../../shared/useSurfaceBootReady";
import { PanelLoadingSkeleton } from "../../../shared/LoadingSkeleton";
import { OverflowTooltip } from "@dokod/ui-system/components/tooltip";
import { usePaneSnapshot, usePaneVisibility } from "../../../shared/useVisibleSnapshot";
import { syncImConnectionState } from "../../../shared/imConnectionState";
import { ChannelsNavigationIcon } from "../../../shared/WorkbenchSurfaceIcons";
import { preloadableLazy } from "../../../shared/preloadableLazy";
import { OverlayErrorBoundary } from "../../../shared/SurfaceErrorBoundary";
import { IAgentWorkbench } from "../../agent/contract";
import { IComputers } from "../../computers/contract";
import { NewComputerDialogGate } from "../../computers/presentation";
import type { WorkRegion } from "../../work-region/contract";
import { useCreateWorkspaceDialog } from "../../workspaces/presentation/createWorkspaceDialogContext";
import { agentDisplayName } from "../../agent-management/contract";
import {
  IAssistantLocale,
  IAssistantService,
  type Binding,
  type ChannelPermissionSnapshot,
} from "../contract";
import {
  classifyChannelListenerError,
  type ChannelListenerErrorKind,
  type ChannelListenerErrorState,
} from "../domain/channelListenerError";
import { resolveChannelReadiness } from "../domain/channelReadiness";
import {
  countConnectableChannels,
  countConnectedChannelBrands,
  groupChannelBindingsByBrand,
  orderedChannelBrands,
  type ChannelBrand,
} from "../domain/channels";
import { slackTokenRejected } from "../domain/slack";
import {
  findTelegramWebhookIssue,
  isTelegramTakeOverIssue,
  TELEGRAM_WEBHOOK_DIAGNOSTIC_KEYS,
  telegramDiagnosticIssues,
} from "../domain/telegram";
import { discordCardIssue, discordDiagnosticIssues, discordTokenRejected } from "../domain/discord";
import {
  AssistantFeishuDialogs,
  preloadFeishuResourcesDialog,
  preloadRegistrationDialog,
} from "./AssistantHostedIntegrations";
import {
  ChannelReadinessBanner,
  type ChannelReadinessActions,
} from "./ChannelReadinessNotice";
import type { SlackSetupMode } from "./SlackDialog";
import { cloudComputers, nextComputerName } from "../../computer-directory/contract";
import { useCloudComputers } from "../../computer-directory/presentation";

const slackDialog = preloadableLazy(() =>
  import("./SlackDialog").then(({ SlackDialogHost }) => ({ default: SlackDialogHost })),
);
const slackSharedManageDialog = preloadableLazy(() =>
  import("./SlackChannelManageDialogs").then(({ SlackSharedManageDialog }) => ({
    default: SlackSharedManageDialog,
  })),
);
const slackPermissionsUpdateDialog = preloadableLazy(() =>
  import("./SlackChannelManageDialogs").then(({ SlackPermissionsUpdateDialog }) => ({
    default: SlackPermissionsUpdateDialog,
  })),
);
const telegramDialog = preloadableLazy(() =>
  import("./TelegramDialog").then(({ TelegramDialog }) => ({ default: TelegramDialog })),
);
const discordDialog = preloadableLazy(() =>
  import("./DiscordDialog").then(({ DiscordDialogHost }) => ({ default: DiscordDialogHost })),
);

type AssistantBinding = Readonly<Binding>;
type Icon = ComponentType<IconProps>;

interface ChannelCardActions {
  onOpenSlack: (connectionId: string) => void;
  onOpenSharedSlackManage: (connectionId: string) => void;
  onOpenSlackPermissionsGuide: (connectionId: string) => void;
  onAddSlackWorkspace: () => void;
  onOpenCustomSlack: () => void;
  onConnectSlackOAuth: (connectionId?: string) => void;
  onOpenDiscord: (connectionId?: string, options?: { replacing: boolean }) => void;
  onRefreshPermissions: (connectionId: string, isTelegram?: boolean) => Promise<boolean>;
  onRequestDisconnect: (binding: AssistantBinding) => void;
}

const FEISHU_LARK_ICON_URL = "https://logos.composio.dev/api/lark";

const brandIcons: Record<ChannelBrand, Icon> = {
  feishu: LarkBrandIcon,
  lark: LarkBrandIcon,
  slack: SlackBrandIcon,
  telegram: TelegramBrandIcon,
  discord: DiscordColorBrandIcon,
};

function PlatformMark({ brand }: { brand: string }) {
  const { t } = useDokodI18n();
  const [imageFailed, setImageFailed] = useState(false);
  const BrandIcon = brandIcons[brand as ChannelBrand];
  if (brand === "feishu" || brand === "lark") {
    return (
      <span
        aria-hidden
        className="dokod-assistant-platform-mark grid shrink-0 place-items-center text-[var(--surface-ink)]"
      >
        {imageFailed ? (
          <LarkBrandIcon size={24} />
        ) : (
          <img
            src={FEISHU_LARK_ICON_URL}
            style={{ width: 24, height: 24 }}
            alt=""
            loading="lazy"
            decoding="async"
            referrerPolicy="no-referrer"
            onError={() => setImageFailed(true)}
            className="rounded-[4px] object-contain"
          />
        )}
      </span>
    );
  }
  if (BrandIcon) {
    return (
      <span
        aria-hidden
        className="dokod-assistant-platform-mark grid shrink-0 place-items-center text-[var(--surface-ink)]"
      >
        <BrandIcon size={24} />
      </span>
    );
  }
  return <Avatar label={brandLabel(brand, t)} size="sm" />;
}

const comingSoonIcons = {
  teams: MicrosoftTeamsBrandIcon,
  line: LineBrandIcon,
} as const;

/** Display-only card: these have no connection flow yet, so they stay out of the channel brands. */
function ComingSoonChannelCard({ brand }: { brand: keyof typeof comingSoonIcons }) {
  const { t } = useDokodI18n();
  const BrandIcon = comingSoonIcons[brand];
  const description = t(`assistant.settings.channels.descriptions.${brand}`);
  return (
    <div className="dokod-redbox-card flex min-h-[84px] min-w-0 flex-col justify-center px-5 py-4">
      <div className="flex min-w-0 items-center justify-between gap-4">
        <div className="flex min-w-0 flex-1 items-center gap-3.5">
          <span
            aria-hidden
            className="dokod-assistant-platform-mark grid shrink-0 place-items-center"
          >
            <BrandIcon size={24} />
          </span>
          <div className="min-w-0 flex-1">
            <div className="truncate text-[14px] font-semibold leading-5 text-[var(--surface-ink)]">
              {t(`assistant.channels.brands.${brand}`)}
            </div>
            <OverflowTooltip label={description}>
              <p className="m-0 mt-1.5 truncate text-[12.5px] leading-[18px] text-[var(--surface-ink-2)]">
                {description}
              </p>
            </OverflowTooltip>
          </div>
        </div>
        <StatusBadge tone="disabled" label={t("assistant.settings.channels.comingSoon")} />
      </div>
    </div>
  );
}

function brandLabel(brand: string, t: DokodTranslateFn): string {
  if (brand === "feishu") return t("assistant.channels.brands.feishu");
  if (brand === "lark") return t("assistant.channels.brands.lark");
  if (brand === "slack") return t("assistant.channels.brands.slack");
  if (brand === "telegram") return t("assistant.channels.brands.telegram");
  if (brand === "discord") return t("assistant.channels.brands.discord");
  return brand || t("assistant.channels.brands.assistantFallback");
}

function brandDescription(brand: string, t: DokodTranslateFn): string {
  if (brand === "slack") return t("assistant.settings.channels.descriptions.slack");
  if (brand === "telegram") return t("assistant.settings.channels.descriptions.telegram");
  if (brand === "discord") return t("assistant.settings.channels.descriptions.discord");
  if (brand === "feishu") return t("assistant.settings.channels.descriptions.feishu");
  if (brand === "lark") return t("assistant.settings.channels.descriptions.lark");
  return "";
}

/** What stops a bound channel: its listener's own error, or the platform refusing replies. */
type BindingError = Omit<ChannelListenerErrorState, "kind"> & {
  readonly kind: ChannelListenerErrorKind | "quota_exceeded";
};

function listenerErrorCardMessage(
  kind: BindingError["kind"],
  brand: string,
  canReinstallSlackApp: boolean,
  canReconnect: boolean,
  t: DokodTranslateFn,
): string {
  if (kind === "credentials_invalid") {
    if (canReconnect) return t("assistant.settings.channels.listenerErrors.feishuCredentialsInvalid");
    if (brand === "discord") return t("assistant.settings.channels.listenerErrors.discordCredentialsInvalid");
    if (canReinstallSlackApp) return t("assistant.settings.channels.listenerErrors.slackCredentialsInvalid");
    return t("assistant.settings.channels.listenerErrors.credentialsInvalid");
  }
  if (kind === "rate_limited") return t("assistant.settings.channels.listenerErrors.rateLimited");
  if (kind === "quota_exceeded") {
    return t("assistant.settings.channels.listenerErrors.quotaExceeded", { brand: brandLabel(brand, t) });
  }
  return t("assistant.settings.channels.listenerErrors.connectionFailed");
}

function slackNeedsReauthorization(
  binding: AssistantBinding,
  permissions: ChannelPermissionSnapshot | undefined,
): boolean {
  return Boolean(
    binding.sharedApp &&
      (binding.installationStatus === "revoked" || slackTokenRejected(permissions)),
  );
}

function bindingError(
  binding: AssistantBinding,
  permissions: ChannelPermissionSnapshot | undefined,
): BindingError | null {
  if (slackNeedsReauthorization(binding, permissions)) return null;
  const tokenRejected =
    binding.brand === "discord" ? discordTokenRejected(permissions) : slackTokenRejected(permissions);
  const listenerError = classifyChannelListenerError(tokenRejected ? "credentials_invalid" : binding.lastError);
  const feishu = binding.brand === "feishu" || binding.brand === "lark";
  // Out of monthly API calls the bot still receives messages, but cannot reply.
  if (feishu && !listenerError?.requiresReconnect && permissions?.checkErrorCode === "RESOURCE_EXHAUSTED") {
    return { kind: "quota_exceeded", tone: "warning", requiresReconnect: false };
  }
  return listenerError;
}

function bindingStatus(
  binding: AssistantBinding,
  permissions: ChannelPermissionSnapshot | undefined,
  t: DokodTranslateFn,
  connecting = false,
): { label: string; tone: "success" | "warning" | "error" | "muted" } {
  if (slackNeedsReauthorization(binding, permissions)) {
    return { label: t("assistant.settings.channels.status.disconnected"), tone: "warning" };
  }
  const listenerError = bindingError(binding, permissions);
  if (listenerError?.kind === "quota_exceeded") {
    return { label: t("assistant.settings.channels.status.quotaExceeded"), tone: "warning" };
  }
  if (listenerError) {
    return listenerError.tone === "error"
      ? { label: t("assistant.settings.channels.status.credentialsInvalid"), tone: "error" }
      : { label: t("assistant.settings.channels.status.error"), tone: "warning" };
  }
  if (binding.bindingStatus === "pending" || binding.bindingStatus === "expired") {
    return {
      label:
        binding.bindingStatus === "expired"
          ? t("assistant.settings.channels.status.expired")
          : t("assistant.settings.channels.status.pending"),
      tone: "warning",
    };
  }
  if (binding.listenerConnected) {
    return { label: t("assistant.settings.channels.status.connected"), tone: "success" };
  }
  if (connecting) {
    return { label: t("assistant.settings.channels.status.connecting"), tone: "warning" };
  }
  return { label: t("assistant.settings.channels.status.disconnected"), tone: "muted" };
}

function statusToBadgeTone(
  tone: "success" | "warning" | "error" | "muted",
): "ok" | "warn" | "err" | "idle" {
  if (tone === "success") return "ok";
  if (tone === "error") return "err";
  if (tone === "warning") return "warn";
  return "idle";
}

function statusToDotTone(
  tone: "success" | "warning" | "error" | "muted",
): "green" | "amber" | "red" | "neutral" {
  if (tone === "success") return "green";
  if (tone === "error") return "red";
  if (tone === "warning") return "amber";
  return "neutral";
}

function slackCustomPermissionUpdateState(
  binding: AssistantBinding,
  permissions: ChannelPermissionSnapshot | undefined,
) {
  const isCustomSlack = binding.brand === "slack" && !binding.sharedApp;
  const active = binding.bindingStatus !== "pending" && binding.bindingStatus !== "expired";
  const hasMissingEvents = Boolean(permissions?.missingEvents?.length);
  // dokod updates a personal App itself (UpdateSlackApp), so no Slack page link is needed.
  const hasMissingPermissions =
    isCustomSlack &&
    active &&
    !slackTokenRejected(permissions) &&
    Boolean(permissions && (permissions.missingScopes.length > 0 || hasMissingEvents));
  const slackHomeTabDisabled =
    isCustomSlack &&
    active &&
    !hasMissingPermissions &&
    !slackTokenRejected(permissions) &&
    Boolean(permissions?.slackHomeTabDisabled);
  return {
    hasMissingPermissions,
    hasMissingEvents,
    slackHomeTabDisabled,
    needsUpdate: hasMissingPermissions || slackHomeTabDisabled,
  };
}

function resourceStatusLabel(value: string, t: DokodTranslateFn): string {
  return (
    ({
      connected: t("assistant.settings.channels.resourceStatus.connected"),
      unauthorized: t("assistant.settings.channels.resourceStatus.unauthorized"),
      expired: t("assistant.settings.channels.resourceStatus.expired"),
    } as Record<string, string>)[value] ??
    t("assistant.settings.channels.resourceStatus.unconfigured")
  );
}

function useBindingPing(
  connectionId: string,
  replies: readonly { readonly id: string; readonly connectionId: string }[],
): boolean {
  const [pinged, setPinged] = useState(false);
  const lastReplyId =
    replies.findLast?.(reply => reply.connectionId === connectionId)?.id ?? "";
  const seenReplyRef = useRef<string | null>(null);
  useEffect(() => {
    if (seenReplyRef.current === null) {
      seenReplyRef.current = lastReplyId;
      return;
    }
    if (lastReplyId && lastReplyId !== seenReplyRef.current) {
      seenReplyRef.current = lastReplyId;
      setPinged(true);
      const timer = setTimeout(() => setPinged(false), 1100);
      return () => clearTimeout(timer);
    }
    return undefined;
  }, [lastReplyId]);
  return pinged;
}

export function AssistantChannelsPage() {
  const { locale, t } = useDokodI18n();
  const service = useService(IAssistantService);
  const localeSync = useService(IAssistantLocale);
  const workbench = useService(IAgentWorkbench);
  const computersService = useService(IComputers);
  const management = workbench.management;
  const state = usePaneSnapshot(service.store);
  const managementState = useSnapshot(management.store);
  const computersState = useSnapshot(computersService.store);
  const directoryActivity = useSnapshot(workbench.computers.store.activity);
  const cloudComputerCount = useCloudComputers().length;
  const { canCreate: cloudAllowed } = usePaneSnapshot(cloudComputerAccessStore);
  const computerCount = usePaneSnapshot(workbench.computers.store).directory.computers.length;
  const addComputerDialog = useCreateWorkspaceDialog();
  const paneVisible = usePaneVisibility();
  useEffect(() => {
    if (!paneVisible) return;
    void preloadRegistrationDialog().catch(() => undefined);
    void preloadFeishuResourcesDialog().catch(() => undefined);
    for (const dialog of [slackDialog, telegramDialog, discordDialog, slackSharedManageDialog, slackPermissionsUpdateDialog]) {
      void dialog.preload().catch(() => undefined);
    }
  }, [paneVisible]);
  const [createDialogOpen, setCreateDialogOpen] = useState(false);
  const [creatingComputer, setCreatingComputer] = useState(false);
  const [sharedManageId, setSharedManageId] = useState<string | null>(null);
  const [permissionsGuideId, setPermissionsGuideId] = useState<string | null>(null);
  const [disconnectTarget, setDisconnectTarget] = useState<AssistantBinding | null>(null);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  useSurfaceBootReady(state.phase !== "loading" || Boolean(state.agent), state.phase === "failed" && !state.agent);

  useEffect(() => {
    if (!paneVisible) return;
    void localeSync.sync();
    void service.refreshBindings().then(() => {
      service.syncChannelPermissions();
    });
    if (management.store.directory.phase !== "ready") {
      void management.start();
    }
  }, [locale, localeSync, management, paneVisible, service]);

  const readinessState = resolveChannelReadiness({
    agent: state.agent,
    directoryPhase: managementState.directory.phase,
    computerCount: cloudAllowed ? cloudComputerCount : computerCount,
  });

  const defaultNewComputerName = useMemo(
    () =>
      nextComputerName(
        new Set<string>(),
        (number) => t("common.computer.name", { number }),
      ),
    [t],
  );
  const labelOfAgent = useCallback(
    (agentKey: string) =>
      agentDisplayName(agentKey, undefined, managementState.directory.catalog),
    [managementState.directory.catalog],
  );
  const openCreateComputer = useCallback(() => {
    if (creatingComputer) return;
    if (!cloudAllowed) {
      addComputerDialog?.open("local");
      return;
    }
    computersService.prepareCreate();
    setCreateDialogOpen(true);
  }, [addComputerDialog, cloudAllowed, computersService, creatingComputer]);
  const openComputers = useCallback(() => {
    workbench.navigate("computers");
  }, [workbench]);
  const handleCreateComputer = useCallback(
    (agentKeys: readonly string[], name: string, workRegion?: WorkRegion) => {
      setCreatingComputer(true);
      void (async () => {
        try {
          const created = await computersService.createComputerWithAgents(agentKeys, name, { workRegion });
          if (!mountedRef.current) return;
          await Promise.all([management.refresh({ silent: true }), service.refreshBindings()]);
          if (!mountedRef.current) return;
          if (!created && cloudComputers(workbench.computers.store).length === 0) {
            toast.error(
              computersService.store.createError ||
                t("assistant.errors.createComputerFailed"),
            );
          }
        } finally {
          if (mountedRef.current) setCreatingComputer(false);
        }
      })();
    },
    [computersService, management, service, t, workbench.computers],
  );
  const readinessActions: ChannelReadinessActions = useMemo(
    () => ({
      state: readinessState,
      creatingComputer,
      onCreateComputer: openCreateComputer,
      onOpenComputers: openComputers,
    }),
    [creatingComputer, openComputers, openCreateComputer, readinessState],
  );

  const bindings = state.agent?.bindings ?? [];
  useEffect(() => {
    void service.loadSlackOAuthConfig();
  }, [service]);
  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const oauthStatus = params.get("slack_oauth");
    if (!oauthStatus) return;
    const reason = params.get("reason") ?? "";
    params.delete("slack_oauth");
    params.delete("reason");
    const nextSearch = params.toString();
    const nextUrl = `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ""}${window.location.hash}`;
    window.history.replaceState(null, "", nextUrl);
    if (oauthStatus === "connected") {
      toast.success(t("assistant.settings.channels.slackOAuthConnected"));
      void service.refreshBindings();
      return;
    }
    if (reason === "access_denied") toast.error(t("assistant.settings.channels.slackOAuthDenied"));
    else if (reason === "already_bound") toast.error(t("assistant.settings.channels.slackOAuthAlreadyBound"));
    else if (reason === "workspace_mismatch") toast.error(t("assistant.settings.channels.slackOAuthWorkspaceMismatch"));
    else if (reason === "other_user") toast.error(t("assistant.settings.channels.slackOAuthOtherUser"));
    else if (reason === "account_mismatch") toast.error(t("assistant.settings.channels.slackOAuthAccountMismatch"), {
      duration: 15_000,
      action: { label: t("assistant.settings.channels.slackOAuthReconnect"), onClick: () => setSlackTarget({ open: true }) },
    });
    else if (reason === "invalid_state") toast.error(t("assistant.settings.channels.slackOAuthExpired"));
    else toast.error(t("assistant.settings.channels.slackOAuthFailed"));
  }, [service, t]);
  useEffect(() => {
    if (state.agent) {
      syncImConnectionState(state.agent.bindings, true, service.account.id);
    }
  }, [service.account.id, state.agent]);

  const connectedCount = countConnectedChannelBrands(
    bindings,
    binding =>
      bindingStatus(binding, state.channelPermissions[binding.connectionId], t).tone === "success",
  );
  const totalConnectable = countConnectableChannels(bindings);
  const telegramState = useSnapshot(service.telegram.store);
  const visibleBrands = orderedChannelBrands(locale);
  const brandGroups = useMemo(
    () => groupChannelBindingsByBrand(bindings, visibleBrands),
    [bindings, visibleBrands],
  );

  const [slackTarget, setSlackTarget] = useState<{
    open: boolean;
    connectionId?: string;
    initialMode?: SlackSetupMode;
  }>({ open: false });
  const refreshSlackChannel = useCallback(
    async (connectedId?: string) => {
      await service.refreshBindings();
      if (connectedId) service.followBinding(connectedId);
    },
    [service],
  );
  const closeSlack = useCallback(() => setSlackTarget({ open: false }), []);
  const [discordTarget, setDiscordTarget] = useState<{
    open: boolean;
    connectionId?: string;
    replacing?: boolean;
  }>({ open: false });
  const closeDiscord = useCallback(() => setDiscordTarget({ open: false }), []);
  const disconnectChannel = useCallback(
    (connectionId: string) => service.unbind(connectionId),
    [service],
  );

  const connectSlackOAuth = useCallback(
    (connectionId?: string) => {
      const returnPath = typeof window !== "undefined" ? window.location.pathname : undefined;
      // The desktop shell takes a page navigation to a provider that returns to
      // dokod as a sign-in, so the authorization opens in the system browser.
      if (isDesktopShell()) {
        void service
          .authorizeSlackExternally({ returnPath, connectionId }, url => {
            window.open(url, "_blank", "noopener,noreferrer");
          })
          .then(connected => {
            if (!connected) return;
            toast.success(t("assistant.settings.channels.slackOAuthConnected"));
            if (connectionId) {
              setSharedManageId(current => (current === connectionId ? null : current));
            } else {
              setSlackTarget(current =>
                current.connectionId || current.initialMode ? current : { open: false },
              );
            }
          });
        return;
      }
      void service.startSlackOAuth({ returnPath, connectionId }).then(url => {
        if (url && typeof window !== "undefined") {
          window.location.assign(url);
        }
      });
    },
    [service, t],
  );

  const refreshChannelPermissions = useCallback(
    async (connectionId: string, isTelegram = false): Promise<boolean> => {
      try {
        const result = await service.checkChannelPermissions(connectionId, true);
        if (!result) return false;
        if (result.channel === "discord") {
          const clean = discordDiagnosticIssues(result.discord).length === 0;
          if (clean) toast.success(t("assistant.settings.channels.discordDiagnostics.upToDate"));
          return clean;
        }
        if (isTelegram) {
          const clean = telegramDiagnosticIssues(result.telegram).length === 0;
          if (clean) toast.success(t("assistant.settings.channels.telegramDiagnostics.upToDate"));
          return clean;
        }
        const upToDate =
          result.missingScopes.length === 0 &&
          !result.missingEvents?.length &&
          !result.slackHomeTabDisabled;
        if (upToDate) toast.success(t("assistant.settings.channels.permissionsUpToDate"));
        return upToDate;
      } catch {
        toast.error(t("assistant.settings.channels.permissionsCheckFailed"));
        return false;
      }
    },
    [service, t],
  );

  const cardActions: ChannelCardActions = useMemo(
    () => ({
      onOpenSlack: (connectionId) => setSlackTarget({ open: true, connectionId }),
      onOpenSharedSlackManage: setSharedManageId,
      onOpenSlackPermissionsGuide: setPermissionsGuideId,
      onAddSlackWorkspace: () => setSlackTarget({ open: true }),
      onOpenCustomSlack: () => setSlackTarget({ open: true, initialMode: "custom" }),
      onConnectSlackOAuth: connectSlackOAuth,
      onOpenDiscord: (connectionId, options) =>
        setDiscordTarget({ open: true, connectionId, ...options }),
      onRefreshPermissions: refreshChannelPermissions,
      onRequestDisconnect: setDisconnectTarget,
    }),
    [connectSlackOAuth, refreshChannelPermissions],
  );

  const connect = (brand: string) => {
    if (brand === "slack") setSlackTarget({ open: true });
    else if (brand === "telegram") service.telegram.open();
    else if (brand === "discord") setDiscordTarget({ open: true });
    else if (brand === "feishu" || brand === "lark") service.registration.open(brand);
  };

  const sharedManageBinding = sharedManageId
    ? bindings.find(b => b.connectionId === sharedManageId && b.sharedApp) ?? null
    : null;
  const sharedManagePermissions = sharedManageBinding
    ? state.channelPermissions[sharedManageBinding.connectionId]
    : undefined;
  const sharedManageStatus = sharedManageBinding
    ? bindingStatus(
        sharedManageBinding,
        sharedManagePermissions,
        t,
        state.connectingBindings.includes(sharedManageBinding.connectionId),
      )
    : { label: "", tone: "muted" as const };

  const permissionsGuideBinding = permissionsGuideId
    ? bindings.find(b => b.connectionId === permissionsGuideId && b.brand === "slack" && !b.sharedApp) ?? null
    : null;
  const permissionsGuideSnapshot = permissionsGuideBinding
    ? state.channelPermissions[permissionsGuideBinding.connectionId]
    : undefined;

  const slackTargetBinding = slackTarget.connectionId
    ? bindings.find(b => b.connectionId === slackTarget.connectionId) ?? null
    : null;
  const slackTargetPermState = slackTargetBinding
    ? slackCustomPermissionUpdateState(
        slackTargetBinding,
        state.channelPermissions[slackTargetBinding.connectionId],
      )
    : null;

  return (
    <div className="dokod-page-surface dokod-surface-assistant h-full min-h-0 min-w-0 overflow-y-auto [scrollbar-gutter:stable]">
      <div className="dokod-grid-page">
        <PageHeader
          variant="editorial"
          icon={<ChannelsNavigationIcon size={18} filled />}
          title={t("assistant.settings.tabs.channels")}
          subtitle={t("assistant.settings.sections.channelsDesc")}
        />
        <div className="dokod-page-content w-full">
          {state.phase === "loading" && !state.agent ? (
            <PanelLoadingSkeleton
              label={t("assistant.settings.loading")}
              className="w-full max-w-xl"
              rows={4}
            />
          ) : !state.agent ? (
            <WorkbenchError
              layout="block"
              scene="chat"
              title={t("assistant.settings.loadFailed")}
              message={state.error}
              onRetry={() => void service.refreshBindings()}
            />
          ) : (
            <section
              aria-label={t("assistant.settings.sections.channels")}
              className="flex flex-col gap-4"
            >
              <div className="flex min-h-6 items-center justify-between gap-3">
                <h2 className="m-0 text-[13.5px] leading-6 font-semibold text-[var(--surface-ink)]">
                  {t("assistant.settings.sections.channels")}
                </h2>
                <Badge
                  variant={connectedCount > 0 ? "default" : "muted"}
                  className="shrink-0 font-mono tabular-nums"
                >
                  <RollingText
                    text={t("assistant.settings.connectedSummary", {
                      connected: connectedCount,
                      total: totalConnectable,
                    })}
                  />
                </Badge>
              </div>
              <ChannelReadinessBanner {...readinessActions} />
              <div className="dokod-page-grid-2">
                {brandGroups.map(group => {
                  if (group.bindings.length === 0) {
                    const title = brandLabel(group.brand, t);
                    const description = brandDescription(group.brand, t);
                    return (
                      <div
                        key={group.brand}
                        className="dokod-redbox-card dokod-redbox-card--interactive flex min-h-[84px] min-w-0 flex-col justify-center px-5 py-4"
                      >
                        <div className="flex min-w-0 items-center justify-between gap-4">
                          <div className="flex min-w-0 flex-1 items-center gap-3.5">
                            <PlatformMark brand={group.brand} />
                            <div className="min-w-0 flex-1">
                              <OverflowTooltip label={title}>
                                <div className="truncate text-[14px] font-semibold leading-5 text-[var(--surface-ink)]">
                                  {title}
                                </div>
                              </OverflowTooltip>
                              <OverflowTooltip label={description}>
                                <p className="m-0 mt-1.5 truncate text-[12.5px] leading-[18px] text-[var(--surface-ink-2)]">
                                  {description}
                                </p>
                              </OverflowTooltip>
                            </div>
                          </div>
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onPointerEnter={() => preloadBrandDialog(group.brand)}
                            onFocus={() => preloadBrandDialog(group.brand)}
                            onClick={() => connect(group.brand)}
                            className="shrink-0"
                          >
                            {t("assistant.settings.channels.connect")}
                          </Button>
                        </div>
                      </div>
                    );
                  }
                  if (group.bindings.length === 1) {
                    const binding = group.bindings[0]!;
                    return (
                      <PlatformCard
                        key={binding.connectionId}
                        binding={binding}
                        actions={cardActions}
                      />
                    );
                  }
                  return (
                    <SlackMultiPlatformCard
                      key={group.brand}
                      brand={group.brand}
                      bindings={group.bindings}
                      actions={cardActions}
                    />
                  );
                })}
                <ComingSoonChannelCard brand="teams" />
                <ComingSoonChannelCard brand="line" />
              </div>
            </section>
          )}
        </div>
      </div>

      <AssistantFeishuDialogs readiness={readinessActions} />
      {slackTarget.open ? (
        <OverlayErrorBoundary open onDismiss={closeSlack}>
          <Suspense fallback={null}>
            <slackDialog.Component
              api={service.slackApi}
              refresh={refreshSlackChannel}
              connectionId={slackTarget.connectionId}
              tokenRejected={slackTokenRejected(
                state.channelPermissions[slackTarget.connectionId ?? ""],
              )}
              onClose={closeSlack}
              onDisconnect={disconnectChannel}
              readiness={readinessActions}
              sharedAppEnabled={state.slackSharedAppEnabled}
              oauthStarting={state.slackOAuthStarting}
              onStartOAuth={() => connectSlackOAuth()}
              initialMode={slackTarget.initialMode}
              accountDisplayName={service.account.displayName}
              assistantService={service}
              hasPermissionUpdate={Boolean(slackTargetPermState?.needsUpdate)}
              onOpenPermissionsGuide={(id) => setPermissionsGuideId(id)}
            />
          </Suspense>
        </OverlayErrorBoundary>
      ) : null}
      {sharedManageBinding ? (
        <OverlayErrorBoundary open onDismiss={() => setSharedManageId(null)}>
          <Suspense fallback={null}>
            <slackSharedManageDialog.Component
              open
              binding={sharedManageBinding}
              permissions={sharedManagePermissions}
              status={{
                label: sharedManageStatus.label,
                tone: statusToBadgeTone(sharedManageStatus.tone),
              }}
              service={service}
              oauthStarting={state.slackOAuthStarting}
              onClose={() => setSharedManageId(null)}
              onReauthorize={connectSlackOAuth}
              onUseOwnSlackApp={cardActions.onOpenCustomSlack}
              onRequestDisconnect={setDisconnectTarget}
            />
          </Suspense>
        </OverlayErrorBoundary>
      ) : null}
      {permissionsGuideBinding ? (
        <OverlayErrorBoundary open onDismiss={() => setPermissionsGuideId(null)}>
          <Suspense fallback={null}>
            <slackPermissionsUpdateDialog.Component
              open
              binding={permissionsGuideBinding}
              permissions={permissionsGuideSnapshot}
              api={service.slackApi}
              onClose={() => setPermissionsGuideId(null)}
              onRefreshPermissions={(id) => refreshChannelPermissions(id, false)}
            />
          </Suspense>
        </OverlayErrorBoundary>
      ) : null}
      {telegramState.open ? (
        <OverlayErrorBoundary open onDismiss={() => service.telegram.close()}>
          <Suspense fallback={null}>
            <telegramDialog.Component
              service={service.telegram}
              readiness={readinessActions}
              assistantService={service}
              onDisconnect={disconnectChannel}
            />
          </Suspense>
        </OverlayErrorBoundary>
      ) : null}
      {discordTarget.open ? (
        <OverlayErrorBoundary open onDismiss={closeDiscord}>
          <Suspense fallback={null}>
            <discordDialog.Component
              api={service.discordApi}
              refresh={refreshSlackChannel}
              connectionId={discordTarget.connectionId}
              replacing={discordTarget.replacing}
              onClose={closeDiscord}
              onDisconnect={disconnectChannel}
              readiness={readinessActions}
              assistantService={service}
            />
          </Suspense>
        </OverlayErrorBoundary>
      ) : null}
      <ConfirmationDialog
        open={Boolean(disconnectTarget)}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) setDisconnectTarget(null);
        }}
        title={t("assistant.settings.channels.disconnectTitle", {
          brand: disconnectTarget ? brandLabel(disconnectTarget.brand, t) : "",
        })}
        description={t("assistant.settings.channels.disconnectDescription", {
          brand: disconnectTarget ? brandLabel(disconnectTarget.brand, t) : "",
        })}
        cancelLabel={t("assistant.settings.channels.cancel")}
        confirmLabel={t("assistant.settings.channels.disconnect")}
        tone="destructive"
        confirmBusy={
          Boolean(disconnectTarget) &&
          state.command === `unbind:${disconnectTarget?.connectionId}`
        }
        onConfirm={() => {
          if (!disconnectTarget) return;
          void disconnectChannel(disconnectTarget.connectionId).then((ok) => {
            if (ok) setDisconnectTarget(null);
          });
        }}
      />
      <NewComputerDialogGate
        open={createDialogOpen}
        onOpenChange={setCreateDialogOpen}
        management={management}
        labelOf={labelOfAgent}
        nextComputerName={defaultNewComputerName}
        createDisabled={
          creatingComputer ||
          directoryActivity.creating ||
          Boolean(directoryActivity.deletingId) ||
          Boolean(computersState.pendingComputer)
        }
        onCreate={handleCreateComputer}
      />
    </div>
  );
}

function preloadSlackSettings(service: IAssistantService, binding: { sharedApp?: boolean; connectionId: string }) {
  if (!binding.sharedApp) service.preloadSlackRegistration(binding.connectionId);
  void (binding.sharedApp ? slackSharedManageDialog : slackDialog).preload().catch(() => undefined);
}

function preloadBrandDialog(brand: string) {
  if (brand === "feishu" || brand === "lark") void preloadRegistrationDialog().catch(() => undefined);
  else if (brand === "slack") void slackDialog.preload().catch(() => undefined);
  else if (brand === "telegram") void telegramDialog.preload().catch(() => undefined);
  else if (brand === "discord") void discordDialog.preload().catch(() => undefined);
}

function BindingOverflowMenu({
  binding,
  ariaTarget,
  includeAddSlackWorkspace,
  oauthStarting,
  actions,
}: {
  binding: AssistantBinding;
  ariaTarget: string;
  includeAddSlackWorkspace: boolean;
  oauthStarting: boolean;
  actions: ChannelCardActions;
}) {
  const { t } = useDokodI18n();
  const service = useService(IAssistantService);
  const feishu = binding.brand === "feishu" || binding.brand === "lark";
  const isSlack = binding.brand === "slack";
  const isTelegram = binding.brand === "telegram";
  const isDiscord = binding.brand === "discord";
  const hasTopActions = isSlack || feishu || isTelegram || isDiscord;

  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          className="text-[var(--text-tertiary)] hover:text-[var(--text-primary)]"
          aria-label={t("assistant.settings.channels.moreActionsAria", { brand: ariaTarget })}
        >
          <MoreHorizontalIcon aria-hidden size={15} />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        className="w-max min-w-[164px] max-w-[min(300px,calc(100vw-24px))]"
      >
        {isSlack && includeAddSlackWorkspace ? (
          <DropdownMenuItem
            onSelect={() => requestAnimationFrame(actions.onAddSlackWorkspace)}
          >
            {t("assistant.settings.channels.slackAnotherWorkspace")}
          </DropdownMenuItem>
        ) : null}
        {isSlack && binding.sharedApp ? (
          <>
            <DropdownMenuItem
              disabled={oauthStarting}
              onSelect={() =>
                requestAnimationFrame(() => actions.onConnectSlackOAuth(binding.connectionId))
              }
            >
              {t("assistant.settings.channels.slackReauthorize")}
            </DropdownMenuItem>
            <DropdownMenuItem
              onSelect={() => requestAnimationFrame(actions.onOpenCustomSlack)}
            >
              {t("assistant.guest.useOwnSlackApp")}
            </DropdownMenuItem>
          </>
        ) : null}
        {isSlack && !binding.sharedApp ? (
          <DropdownMenuItem
            onSelect={() =>
              requestAnimationFrame(() => actions.onOpenSlackPermissionsGuide(binding.connectionId))
            }
          >
            {t("assistant.settings.channels.slackUpdateApp")}
          </DropdownMenuItem>
        ) : null}
        {feishu ? (
          <DropdownMenuItem
            onSelect={() =>
              requestAnimationFrame(() => {
                if (binding.brand === "feishu" || binding.brand === "lark") {
                  service.registration.open(binding.brand);
                }
              })
            }
          >
            {t("assistant.settings.channels.reconnect")}
          </DropdownMenuItem>
        ) : null}
        {isTelegram ? (
          <DropdownMenuItem
            onSelect={() =>
              requestAnimationFrame(() =>
                service.telegram.open(binding.connectionId, { replacing: true }),
              )
            }
          >
            {t("assistant.settings.channels.telegramDiagnostics.updateToken")}
          </DropdownMenuItem>
        ) : null}
        {isDiscord ? (
          <DropdownMenuItem
            onSelect={() =>
              requestAnimationFrame(() =>
                actions.onOpenDiscord(binding.connectionId, { replacing: true }),
              )
            }
          >
            {t("assistant.settings.channels.discordReplaceToken")}
          </DropdownMenuItem>
        ) : null}
        {hasTopActions ? <DropdownMenuSeparator /> : null}
        <DropdownMenuItem
          variant="destructive"
          onSelect={() => requestAnimationFrame(() => actions.onRequestDisconnect(binding))}
        >
          {t("assistant.settings.channels.disconnect")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Compact single-row alert strip shared by single-brand cards and multi-Slack rows. */
function BindingAlertStrip({
  binding,
  permissions,
  oauthStarting,
  compact = false,
  actions,
}: {
  binding: AssistantBinding;
  permissions: ChannelPermissionSnapshot | undefined;
  oauthStarting: boolean;
  compact?: boolean;
  actions: ChannelCardActions;
}) {
  const { t } = useDokodI18n();
  const service = useService(IAssistantService);
  const feishu = binding.brand === "feishu" || binding.brand === "lark";
  const isSlack = binding.brand === "slack";
  const isTelegram = binding.brand === "telegram";
  const isDiscord = binding.brand === "discord";
  const sharedRevoked = slackNeedsReauthorization(binding, permissions);
  const canReinstallSlackApp = isSlack && !binding.sharedApp;
  const listenerError = bindingError(binding, permissions);
  const active = binding.bindingStatus !== "pending" && binding.bindingStatus !== "expired";
  const containerClass = compact
    ? "ml-3.5 flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-control)] border border-[color-mix(in_srgb,var(--status-warning-strong)_30%,var(--border-1))] bg-[var(--surface-warning-subtle)] px-2.5 py-1.5"
    : "flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-1)] pt-2.5";

  const discordIssue = isDiscord ? discordCardIssue(binding.lastError, permissions, active) : null;
  if (discordIssue?.kind === "intent_disabled") {
    return (
      <WorkbenchError
        layout="compact"
        className={compact ? "ml-3.5 w-auto" : "border-t border-[var(--border-1)] pt-2.5"}
        live="off"
        title={t("assistant.settings.channels.discordDiagnostics.intentDisabled")}
      >
        <ErrorStateAction asChild>
          <a href={discordIssue.href} target="_blank" rel="noopener noreferrer" data-open-external>
            {t("assistant.settings.channels.discordDiagnostics.openBotSettings")}
          </a>
        </ErrorStateAction>
      </WorkbenchError>
    );
  }
  if (discordIssue && !listenerError) {
    return (
      <div className={containerClass}>
        <span className="inline-flex min-w-0 flex-1 items-center gap-1.5 text-[12px] leading-4 text-[var(--status-warning-strong)]">
          <StatusDot tone="amber" size="xs" className="shrink-0" />
          <span className="min-w-0 truncate">
            {t("assistant.settings.channels.discordDiagnostics.noServers")}
          </span>
        </span>
        <Button asChild variant="outline" size="xs" className="shrink-0">
          <a href={discordIssue.href} target="_blank" rel="noopener noreferrer" data-open-external>
            {t("assistant.settings.channels.discordDiagnostics.inviteBot")}
          </a>
        </Button>
      </div>
    );
  }

  const listenerActions = listenerError?.requiresReconnect ? (
    <>
      {canReinstallSlackApp || isDiscord ? (
        <ErrorStateAction
          onClick={() =>
            isDiscord
              ? actions.onOpenDiscord(binding.connectionId, { replacing: true })
              : actions.onOpenSlack(binding.connectionId)
          }
        >
          {t(
            isDiscord
              ? "assistant.settings.channels.discordReplaceToken"
              : "assistant.settings.channels.slackReinstall",
          )}
        </ErrorStateAction>
      ) : null}
      {feishu ? (
        <ErrorStateAction
          onClick={() => {
            if (binding.brand === "feishu" || binding.brand === "lark") {
              service.registration.open(binding.brand);
            }
          }}
        >
          {t("assistant.settings.channels.reconnect")}
        </ErrorStateAction>
      ) : null}
      {!compact ? (
        <ErrorStateAction onClick={() => actions.onRequestDisconnect(binding)}>
          {t("assistant.settings.channels.disconnect")}
        </ErrorStateAction>
      ) : null}
    </>
  ) : undefined;
  if (listenerError?.tone === "error") {
    return (
      <WorkbenchError
        layout="compact"
        className={compact ? "ml-3.5 w-auto" : "border-t border-[var(--border-1)] pt-2.5"}
        message={listenerErrorCardMessage(listenerError.kind, binding.brand, canReinstallSlackApp, feishu, t)}
      >
        {listenerActions}
      </WorkbenchError>
    );
  }
  if (listenerError) {
    const errBoxClass = compact
      ? "ml-3.5 flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-control)] border border-[color-mix(in_srgb,var(--status-warning-strong)_30%,var(--border-1))] bg-[var(--surface-warning-subtle)] px-2.5 py-1.5"
      : "flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-1)] pt-2.5";
    return (
      <div className={errBoxClass} role="alert">
        <span className="inline-flex min-w-0 flex-1 items-center gap-1.5 text-[12px] leading-4 text-[var(--status-warning-strong)]">
          <StatusDot tone="amber" size="xs" className="shrink-0" />
          <span className="min-w-0">
            {listenerErrorCardMessage(listenerError.kind, binding.brand, canReinstallSlackApp, feishu, t)}
          </span>
        </span>
        {listenerActions ? <div className="flex shrink-0 items-center gap-1.5">{listenerActions}</div> : null}
      </div>
    );
  }

  if (isSlack && binding.sharedApp && !sharedRevoked && permissions && permissions.missingScopes.length > 0) {
    return (
      <div className={containerClass}>
        <span className="inline-flex min-w-0 flex-1 items-center gap-1.5 text-[12px] leading-4 text-[var(--status-warning-strong)]">
          <StatusDot tone="amber" size="xs" className="shrink-0" />
          <span className="min-w-0 truncate">
            {t("assistant.settings.channels.slackSharedPermissionsMissing")}
          </span>
        </span>
        <div className="flex shrink-0 items-center gap-1.5">
          <Button
            type="button"
            variant="outline"
            size="xs"
            disabled={oauthStarting}
            onClick={() => actions.onConnectSlackOAuth(binding.connectionId)}
          >
            {t("assistant.settings.channels.slackReauthorize")}
          </Button>
          {!compact ? (
            <Button
              type="button"
              variant="ghost"
              size="xs"
              disabled={permissions.checking}
              onClick={() => void actions.onRefreshPermissions(binding.connectionId, false)}
            >
              {permissions.checking
                ? t("assistant.settings.channels.checkingPermissions")
                : t("assistant.settings.channels.refreshPermissions")}
            </Button>
          ) : null}
        </div>
      </div>
    );
  }

  const customSlackPerm = slackCustomPermissionUpdateState(binding, permissions);
  if (customSlackPerm.needsUpdate && permissions) {
    return (
      <div className={containerClass}>
        <span className="inline-flex min-w-0 flex-1 items-center gap-1.5 text-[12px] leading-4 text-[var(--status-warning-strong)]">
          <StatusDot tone="amber" size="xs" className="shrink-0" />
          <span className="min-w-0 truncate">
            {customSlackPerm.slackHomeTabDisabled
              ? t("assistant.settings.channels.slackHomeTabDisabled")
              : customSlackPerm.hasMissingEvents
                ? t("assistant.settings.channels.eventsUpdateNotice")
                : t("assistant.settings.channels.permissionsUpdateNotice", {
                    count: permissions.missingScopes.length,
                  })}
          </span>
        </span>
        <Button
          type="button"
          variant="outline"
          size="xs"
          className="shrink-0"
          onClick={() => actions.onOpenSlackPermissionsGuide(binding.connectionId)}
        >
          {customSlackPerm.slackHomeTabDisabled || customSlackPerm.hasMissingEvents
            ? t("assistant.settings.channels.updateApp")
            : t("assistant.settings.channels.updatePermissions")}
        </Button>
      </div>
    );
  }

  const hasMissingEvents = Boolean(permissions?.missingEvents?.length);
  if (
    feishu &&
    active &&
    permissions?.updateUrl &&
    (permissions.missingScopes.length > 0 || hasMissingEvents)
  ) {
    return (
      <div className={containerClass}>
        <span className="inline-flex min-w-0 flex-1 items-center gap-1.5 text-[12px] leading-4 text-[var(--status-warning-strong)]">
          <StatusDot tone="amber" size="xs" className="shrink-0" />
          <span className="min-w-0 truncate">
            {hasMissingEvents
              ? t("assistant.settings.channels.eventsUpdateNotice")
              : t("assistant.settings.channels.permissionsUpdateNotice", {
                  count: permissions.missingScopes.length,
                })}
          </span>
        </span>
        <div className="flex shrink-0 items-center gap-1.5">
          <Button asChild variant="outline" size="xs">
            <a
              href={permissions.updateUrl}
              target="_blank"
              rel="noopener noreferrer"
              data-open-external
            >
              {hasMissingEvents
                ? t("assistant.settings.channels.updateApp")
                : t("assistant.settings.channels.updatePermissions")}
            </a>
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="xs"
            disabled={permissions.checking}
            onClick={() => void actions.onRefreshPermissions(binding.connectionId, false)}
          >
            {permissions.checking
              ? t("assistant.settings.channels.checkingPermissions")
              : t("assistant.settings.channels.refreshPermissions")}
          </Button>
        </div>
      </div>
    );
  }

  if (isTelegram && active && permissions) {
    const checkErrorCode = permissions.checkErrorCode ?? "";
    if (checkErrorCode) {
      if (checkErrorCode === "PERMISSION_DENIED" || checkErrorCode === "UNAUTHENTICATED") {
        return (
          <WorkbenchError
            layout="compact"
            className={compact ? "ml-3.5 w-auto" : "border-t border-[var(--border-1)] pt-2.5"}
            message={t("assistant.settings.channels.telegramDiagnostics.tokenRevoked")}
          >
            <ErrorStateAction onClick={() => service.telegram.open(binding.connectionId, { replacing: true })}>
              {t("assistant.settings.channels.telegramDiagnostics.updateToken")}
            </ErrorStateAction>
          </WorkbenchError>
        );
      }
      return (
        <div className={containerClass}>
          <span className="inline-flex min-w-0 flex-1 items-center gap-1.5 text-[12px] leading-4 text-[var(--status-warning-strong)]">
            <StatusDot tone="amber" size="xs" className="shrink-0" />
            <span className="min-w-0 truncate">
              {t("assistant.settings.channels.telegramDiagnostics.checkFailed")}
            </span>
          </span>
          <Button
            type="button"
            variant="outline"
            size="xs"
            className="shrink-0"
            onClick={() => void actions.onRefreshPermissions(binding.connectionId, true)}
          >
            {t("assistant.settings.channels.refreshPermissions")}
          </Button>
        </div>
      );
    }
    const issues = telegramDiagnosticIssues(permissions.telegram);
    if (issues.length > 0) {
      const webhookIssue = findTelegramWebhookIssue(issues);
      const danger = Boolean(webhookIssue && isTelegramTakeOverIssue(webhookIssue));
      const summary = webhookIssue
        ? t(TELEGRAM_WEBHOOK_DIAGNOSTIC_KEYS[webhookIssue])
        : t("assistant.settings.channels.telegramDiagnostics.issuesSummary", {
            count: issues.length,
          });
      if (danger) {
        return (
          <WorkbenchError
            layout="compact"
            className={compact ? "ml-3.5 w-auto" : "border-t border-[var(--border-1)] pt-2.5"}
            live="off"
            message={summary}
          >
            <ErrorStateAction
              onPointerEnter={() => service.telegram.preload(binding.connectionId)}
              onFocus={() => service.telegram.preload(binding.connectionId)}
              onClick={() => service.telegram.open(binding.connectionId)}
            >
              {t("assistant.settings.channels.telegramDiagnostics.reviewSettings")}
            </ErrorStateAction>
          </WorkbenchError>
        );
      }
      return (
        <div className={containerClass}>
          <span className="inline-flex min-w-0 flex-1 items-center gap-1.5 text-[12px] leading-4 text-[var(--status-warning-strong)]">
            <StatusDot tone="amber" size="xs" className="shrink-0" />
            <span className="min-w-0 truncate">{summary}</span>
          </span>
          <Button
            type="button"
            variant="outline"
            size="xs"
            className="shrink-0"
            onPointerEnter={() => service.telegram.preload(binding.connectionId)}
            onFocus={() => service.telegram.preload(binding.connectionId)}
            onClick={() => service.telegram.open(binding.connectionId)}
          >
            {t("assistant.settings.channels.telegramDiagnostics.reviewSettings")}
          </Button>
        </div>
      );
    }
  }

  return null;
}

/** What the bot and the owner's personal authorization can each do on a Feishu or Lark card. */
function ChannelIdentityRows({
  binding,
  status,
  onPreloadPanel,
  onOpenPanel,
}: {
  binding: AssistantBinding;
  status: ReturnType<typeof bindingStatus>;
  onPreloadPanel: () => void;
  onOpenPanel: () => void;
}) {
  const { t } = useDokodI18n();
  const { feishuResources } = useService(IAssistantService);
  const authorized = binding.resourceStatus === "connected";
  const expired = binding.resourceStatus === "expired";
  const botCapability = authorized
    ? t("assistant.settings.channels.identity.botMessages")
    : t("assistant.settings.channels.identity.botMessagesOnly");
  const resourceLabel = resourceStatusLabel(binding.resourceStatus, t);
  const personalCapability = t("assistant.settings.channels.identity.personalResources");

  const startAuthorization = () => {
    onOpenPanel();
    // The panel reads the current grant when it opens and ignores authorization until then.
    const start = () => {
      if (feishuResources.store.busy) return;
      unsubscribe();
      const current = feishuResources.store.authorization;
      // Same rule as the panel's own button: keep a finished grant or a code already on screen.
      if (!current || current.status === "connected" || current.flowStatus === "pending") return;
      if (expired) feishuResources.reauthorize();
      else feishuResources.authorize();
    };
    const unsubscribe = subscribe(feishuResources.store, start);
    start();
  };

  return (
    <div className="flex min-w-0 flex-col gap-2 border-t border-[var(--border-1)] pt-2.5 text-[12px] leading-4">
      <div className="flex min-h-6 min-w-0 items-center gap-2">
        <span className="shrink-0 font-medium text-[var(--surface-ink)]">
          {t("assistant.settings.channels.identity.bot")}
        </span>
        <StatusBadge tone={statusToBadgeTone(status.tone)} size="sm" label={status.label} />
        {status.tone === "success" ? (
          <OverflowTooltip label={botCapability}>
            <span className="min-w-0 flex-1 truncate text-[var(--surface-ink-2)]">{botCapability}</span>
          </OverflowTooltip>
        ) : null}
      </div>
      <div className="flex min-h-6 min-w-0 flex-wrap items-center gap-2">
        <span className="flex min-w-0 flex-[1_1_12rem] items-center gap-1.5">
          <StatusDot tone={authorized ? "green" : "amber"} size="xs" className="shrink-0" />
          <OverflowTooltip label={resourceLabel}>
            <span
              className={`min-w-0 truncate font-medium ${
                authorized ? "text-[var(--surface-ink)]" : "text-[var(--status-warning-strong)]"
              }`}
            >
              {resourceLabel}
            </span>
          </OverflowTooltip>
          {authorized ? (
            <>
              <span aria-hidden="true" className="h-3 w-px shrink-0 bg-[var(--border-2)]" />
              <OverflowTooltip label={personalCapability}>
                <span className="min-w-0 truncate text-[var(--surface-ink-2)]">{personalCapability}</span>
              </OverflowTooltip>
            </>
          ) : null}
        </span>
        {authorized ? null : (
          <Button
            type="button"
            variant="outline"
            size="xs"
            className="shrink-0"
            onPointerEnter={onPreloadPanel}
            onFocus={onPreloadPanel}
            onClick={startAuthorization}
          >
            {expired
              ? t("assistant.channels.feishuResources.reauthorize")
              : t("assistant.channels.feishuResources.authorize")}
          </Button>
        )}
      </div>
    </div>
  );
}

function PlatformCard({
  binding,
  actions,
}: {
  binding: AssistantBinding;
  actions: ChannelCardActions;
}) {
  const { t } = useDokodI18n();
  const service = useService(IAssistantService);
  const state = usePaneSnapshot(service.store);
  const pinged = useBindingPing(binding.connectionId, state.replies);
  const permissions = state.channelPermissions[binding.connectionId];
  const status = bindingStatus(
    binding,
    permissions,
    t,
    state.connectingBindings.includes(binding.connectionId),
  );
  const feishu = binding.brand === "feishu" || binding.brand === "lark";
  const isSlack = binding.brand === "slack";
  const sharedRevoked = slackNeedsReauthorization(binding, permissions);
  const brand = brandLabel(binding.brand, t);
  const slackTeamName = isSlack ? (binding.teamName ?? "").trim() : "";
  const bindingDisplayName = binding.displayName.trim();
  const accountLabel =
    bindingDisplayName || slackTeamName || brandDescription(binding.brand, t);
  const secondaryTeamLabel =
    bindingDisplayName && slackTeamName && bindingDisplayName !== slackTeamName
      ? slackTeamName
      : "";

  const preloadSettings = () => {
    if (feishu) {
      void preloadFeishuResourcesDialog().catch(() => undefined);
      service.feishuResources.preload(binding.connectionId);
    } else if (isSlack) {
      preloadSlackSettings(service, binding);
    } else if (binding.brand === "telegram") {
      service.telegram.preload(binding.connectionId);
      void telegramDialog.preload().catch(() => undefined);
    } else if (binding.brand === "discord") {
      service.preloadDiscordRegistration(binding.connectionId);
      void discordDialog.preload().catch(() => undefined);
    }
  };

  const openSettings = () => {
    if (feishu) {
      service.feishuResources.open(
        binding.connectionId,
        binding.brand === "lark" ? "lark" : "feishu",
      );
    } else if (binding.brand === "slack") {
      if (binding.sharedApp) {
        if (sharedRevoked) actions.onConnectSlackOAuth(binding.connectionId);
        else actions.onOpenSharedSlackManage(binding.connectionId);
      } else {
        actions.onOpenSlack(binding.connectionId);
      }
    } else if (binding.brand === "telegram") {
      service.telegram.open(binding.connectionId);
    } else if (binding.brand === "discord") {
      actions.onOpenDiscord(binding.connectionId);
    }
  };

  return (
    <div
      className={`dokod-redbox-card dokod-redbox-card--interactive flex min-h-[84px] min-w-0 flex-col justify-center gap-3 px-5 py-4 transition-[background-color,border-color] duration-[var(--duration-press)] ${pinged ? "dokod-channel-ping" : ""}`}
    >
      <div className="flex min-w-0 items-center justify-between gap-4">
        <div className="flex min-w-0 flex-1 items-center gap-3.5">
          <PlatformMark brand={binding.brand} />
          <div className="min-w-0 flex-1">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <div className="truncate text-[14px] font-semibold leading-5 text-[var(--surface-ink)]">
                {brand}
              </div>
              {feishu ? null : (
                <StatusBadge tone={statusToBadgeTone(status.tone)} size="sm" label={status.label} />
              )}
            </div>
            <div className="mt-1.5 flex min-w-0 items-center gap-2 type-small">
              <OverflowTooltip label={accountLabel}>
                <span className="min-w-0 truncate text-[var(--surface-ink-2)]">
                  {accountLabel}
                </span>
              </OverflowTooltip>
              {secondaryTeamLabel ? (
                <>
                  <span aria-hidden="true" className="h-3 w-px shrink-0 bg-[var(--border-2)]" />
                  <OverflowTooltip label={secondaryTeamLabel}>
                    <span className="min-w-0 max-w-[46%] shrink-0 truncate text-[var(--surface-ink-3)]">
                      {secondaryTeamLabel}
                    </span>
                  </OverflowTooltip>
                </>
              ) : null}
            </div>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={sharedRevoked && state.slackOAuthStarting}
            onPointerEnter={preloadSettings}
            onFocus={preloadSettings}
            onClick={openSettings}
          >
            {sharedRevoked
              ? t("assistant.settings.channels.slackReconnect")
              : t("assistant.settings.channels.manageChannel")}
          </Button>
          <BindingOverflowMenu
            binding={binding}
            ariaTarget={brand}
            includeAddSlackWorkspace={isSlack}
            oauthStarting={state.slackOAuthStarting}
            actions={actions}
          />
        </div>
      </div>

      {feishu ? (
        <ChannelIdentityRows
          binding={binding}
          status={status}
          onPreloadPanel={preloadSettings}
          onOpenPanel={openSettings}
        />
      ) : null}

      <BindingAlertStrip
        binding={binding}
        permissions={permissions}
        oauthStarting={state.slackOAuthStarting}
        actions={actions}
      />
    </div>
  );
}

function SlackMultiPlatformCard({
  brand,
  bindings,
  actions,
}: {
  brand: string;
  bindings: readonly AssistantBinding[];
  actions: ChannelCardActions;
}) {
  const { t } = useDokodI18n();
  const service = useService(IAssistantService);
  const state = usePaneSnapshot(service.store);
  const statuses = bindings.map(binding =>
    bindingStatus(
      binding,
      state.channelPermissions[binding.connectionId],
      t,
      state.connectingBindings.includes(binding.connectionId),
    ),
  );
  const okCount = statuses.filter(item => item.tone === "success").length;
  const hasError = statuses.some(item => item.tone === "error");
  const hasWarning = statuses.some(item => item.tone === "warning");

  const summaryTone: "ok" | "warn" | "err" | "idle" =
    okCount === bindings.length
      ? "ok"
      : hasError
        ? "err"
        : okCount > 0 || hasWarning
          ? "warn"
          : "idle";
  const summaryLabel =
    okCount === bindings.length
      ? t("assistant.settings.channels.slackConnectedCount", { count: okCount })
      : okCount > 0
        ? t("assistant.settings.channels.slackPartialConnectedCount", {
            connected: okCount,
            total: bindings.length,
          })
        : statuses[0]?.label ?? t("assistant.settings.channels.status.disconnected");

  return (
    <div className="dokod-redbox-card dokod-redbox-card--interactive flex min-h-[84px] min-w-0 flex-col justify-center gap-3 px-5 py-4">
      <div className="flex min-w-0 items-center justify-between gap-3">
        <div className="flex min-w-0 flex-1 items-center gap-3.5">
          <PlatformMark brand={brand} />
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <div className="truncate text-[14px] font-semibold leading-5 text-[var(--surface-ink)]">
              {brandLabel(brand, t)}
            </div>
            <StatusBadge tone={summaryTone} size="sm" label={summaryLabel} />
          </div>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="shrink-0"
          onPointerEnter={() => void slackDialog.preload().catch(() => undefined)}
          onFocus={() => void slackDialog.preload().catch(() => undefined)}
          onClick={actions.onAddSlackWorkspace}
        >
          <AddIcon aria-hidden size={14} />
          {t("assistant.settings.channels.slackAddWorkspace")}
        </Button>
      </div>

      <div className="flex flex-col divide-y divide-[var(--border-1)] border-t border-[var(--border-1)]">
        {bindings.map(binding => (
          <SlackConnectionRow
            key={binding.connectionId}
            binding={binding}
            actions={actions}
          />
        ))}
      </div>
    </div>
  );
}

function SlackConnectionRow({
  binding,
  actions,
}: {
  binding: AssistantBinding;
  actions: ChannelCardActions;
}) {
  const { t } = useDokodI18n();
  const service = useService(IAssistantService);
  const state = usePaneSnapshot(service.store);
  const pinged = useBindingPing(binding.connectionId, state.replies);
  const permissions = state.channelPermissions[binding.connectionId];
  const status = bindingStatus(
    binding,
    permissions,
    t,
    state.connectingBindings.includes(binding.connectionId),
  );
  const sharedRevoked = slackNeedsReauthorization(binding, permissions);
  const slackTeamName = (binding.teamName ?? "").trim();
  const bindingDisplayName = binding.displayName.trim();
  const primaryLabel =
    bindingDisplayName || slackTeamName || brandDescription(binding.brand, t);
  const secondaryTeamLabel =
    bindingDisplayName && slackTeamName && bindingDisplayName !== slackTeamName
      ? slackTeamName
      : "";

  const openManage = () => {
    if (binding.sharedApp) {
      if (sharedRevoked) actions.onConnectSlackOAuth(binding.connectionId);
      else actions.onOpenSharedSlackManage(binding.connectionId);
    } else {
      actions.onOpenSlack(binding.connectionId);
    }
  };

  return (
    <div
      className={`flex min-w-0 flex-col gap-2 py-2.5 first:pt-2.5 last:pb-0 ${pinged ? "dokod-channel-ping" : ""}`}
    >
      <div className="flex min-w-0 items-center justify-between gap-2.5">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <div className="flex min-w-0 items-center gap-2">
            <StatusDot tone={statusToDotTone(status.tone)} size="xs" className="shrink-0" />
            <OverflowTooltip label={primaryLabel}>
              <span className="min-w-0 truncate text-[13px] font-medium leading-4 text-[var(--surface-ink)]">
                {primaryLabel}
              </span>
            </OverflowTooltip>
          </div>
          <div className="flex min-w-0 flex-wrap items-center gap-1.5 pl-3.5 text-[12px] leading-4 text-[var(--surface-ink-3)]">
            {secondaryTeamLabel ? (
              <OverflowTooltip label={secondaryTeamLabel}>
                <span className="min-w-0 truncate">{secondaryTeamLabel}</span>
              </OverflowTooltip>
            ) : null}
            <Badge variant="muted" className="h-[18px] px-1.5 text-[10.5px] font-normal">
              {binding.sharedApp
                ? t("assistant.settings.channels.slackAppShared")
                : t("assistant.settings.channels.slackAppCustom")}
            </Badge>
            {status.tone !== "success" ? (
              <span
                className={
                  status.tone === "error"
                    ? "text-[var(--state-danger)]"
                    : status.tone === "warning"
                      ? "text-[var(--status-warning-strong)]"
                      : "text-[var(--surface-ink-3)]"
                }
              >
                {status.label}
              </span>
            ) : null}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <Button
            type="button"
            variant="outline"
            size="xs"
            disabled={sharedRevoked && state.slackOAuthStarting}
            onPointerEnter={() => {
              preloadSlackSettings(service, binding);
            }}
            onFocus={() => {
              preloadSlackSettings(service, binding);
            }}
            onClick={openManage}
          >
            {sharedRevoked
              ? t("assistant.settings.channels.slackReconnect")
              : t("assistant.settings.channels.manageChannel")}
          </Button>
          <BindingOverflowMenu
            binding={binding}
            ariaTarget={primaryLabel}
            includeAddSlackWorkspace={false}
            oauthStarting={state.slackOAuthStarting}
            actions={actions}
          />
        </div>
      </div>

      <BindingAlertStrip
        binding={binding}
        permissions={permissions}
        oauthStarting={state.slackOAuthStarting}
        compact
        actions={actions}
      />
    </div>
  );
}
