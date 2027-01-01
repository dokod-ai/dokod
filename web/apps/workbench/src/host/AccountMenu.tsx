import { HOVER_OPEN_STYLE } from "@dokod/ui-system/hover-timing";
import { signInModal } from "./sign-in/signInModalEntry";
import { Suspense, useState, useRef, useCallback, useEffect, type MouseEvent as ReactMouseEvent, type ComponentProps, type ReactNode } from "react";
import { useSnapshot } from "valtio";
import { Avatar } from "@dokod/ui-system/components/avatar";
import { Button } from "@dokod/ui-system/components/button";
import { type CopiedPopAnchor } from "@dokod/ui-system/components/copy-feedback";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@dokod/ui-system/components/dropdown-menu";
import {
  ArrowUpRightIcon,
  DiscordBrandIcon,
  GitHubBrandIcon,
  WebIcon,
  RefreshIcon,
  SignOutIcon,
  UserRoundLinedIcon,
  WarningLinedIcon,
  XBrandIcon,
} from "@dokod/ui-system/icons";
import type { DokodApplication } from "../app/runtime";
import type { WorkbenchSurface } from "../modules/agent/contract";
import { workbenchSurfaceGlyphs } from "../modules/agent/presentation/WorkbenchNavigation";
import { ComputersAndAgentsNavigationIcon, DokoSettingsIcon } from "../shared/WorkbenchSurfaceIcons";
import { IAccountCredits, type AccountCreditsService } from "../modules/account-credits/contract";
import { IBillingPreview, type BillingPreviewService } from "../modules/billing-preview/contract";
import { BillingPreviewSetting } from "../modules/billing-preview/presentation";
import { IPromptSuggestions, type PromptSuggestionsService } from "../modules/prompt-suggestions/contract";
import { PromptSuggestionsSetting } from "../modules/prompt-suggestions/presentation/PromptSuggestionsSetting";
import { IUnreadRecaps, type UnreadRecapsService } from "../modules/unread-recap/contract";
import { UnreadRecapSetting } from "../modules/unread-recap/presentation/UnreadRecapSetting";
import {
  AccountCenterGate,
  preloadAccountCenter,
  accountCreditsMenu,
  AccountTierLabel,
  billingFaq,
  type AccountCenterEntry,
} from "../modules/account-credits/presentation";
import {
  ISettings,
  type SettingsService,
} from "../modules/settings/contract";
import { warmGeneralSettingsData } from "./RailSettingsButton";
import { SettingsDialog } from "../modules/settings/presentation";
import { IAccountProfile } from "../modules/account-profile/contract";
import { onDesktopSettingsOpenRequested } from "../shared/desktopShell";
import { shouldSkipBackgroundPreload } from "../shared/backgroundPreloadPolicy";
import { useWorkbenchShell } from "../modules/workbench-shell/presentation";
import { websiteUrl } from "../shared/webConfig";
import { useCopyFeedback } from "../shared/useCopyFeedback";
import { AccountProfileAvatar, AccountProfileHeader, AccountAvatarEditor } from "../modules/account-profile/presentation";
import { useDokodI18n } from "../i18n";
import { markGitHubStarred, resolveGitHubStarRepoUrl } from "../shared/githubStarPrompt";

/** Opening preloads the account center, so it keeps its earlier rest. */
const ACCOUNT_MENU_HOVER_OPEN_DELAY_MS = 160;
const ACCOUNT_MENU_HOVER_CLOSE_DELAY_MS = 200;

const ACCOUNT_MENU_COMMUNITY_LINKS = [
  { id: "github", label: "GitHub", href: "https://github.com/dokod-ai", Icon: GitHubBrandIcon },
  { id: "x", label: "X", href: "https://x.com/dokod_ai", Icon: XBrandIcon },
  { id: "discord", label: "Discord", href: "https://discord.gg/5CGpY3y6Vt", Icon: DiscordBrandIcon },
] as const;

function AccountMenuNavigationItems({
  settings,
  surface,
  onNavigateSurface,
  onPreloadSurface,
}: {
  settings: SettingsService;
  surface?: WorkbenchSurface;
  onNavigateSurface?(surface: WorkbenchSurface): void;
  onPreloadSurface?(
    surface: WorkbenchSurface,
    intent?: "hover" | "pointerdown",
  ): Promise<boolean | void> | boolean | void;
}) {
  const { t } = useDokodI18n();
  const settingsState = useSnapshot(settings.store);
  const items = settingsState.preferences.navigation.accountMenu.filter(
    (id) => id !== "workspaces",
  );
  if (items.length === 0) return null;
  return (
    <>
      {items.map((id) => {
        const isUnifiedEntry = id === "computers";
        const Icon = isUnifiedEntry
          ? ComputersAndAgentsNavigationIcon
          : workbenchSurfaceGlyphs[id];
        const isActive = isUnifiedEntry
          ? surface === "computers" || surface === "workspaces"
          : surface === id;
        return (
          <DropdownMenuItem
            key={id}
            data-active={isActive ? "true" : undefined}
            onMouseEnter={() => { void onPreloadSurface?.(id, "hover"); }}
            onFocus={() => { void onPreloadSurface?.(id, "hover"); }}
            onPointerDown={() => { void onPreloadSurface?.(id, "pointerdown"); }}
            onSelect={() => onNavigateSurface?.(id)}
          >
            <Icon aria-hidden="true" size={18} filled={isActive} />
            {isUnifiedEntry
              ? t("agent.navigation.labels.unifiedAgentComputers")
              : t(`common.nav.${id}`)}
          </DropdownMenuItem>
        );
      })}
      <DropdownMenuSeparator />
    </>
  );
}

/** The settings dialog of a signed-in account, told whether machine minutes limit it now. */
function AccountSettingsDialog({ credits, billingPreview, promptSuggestions, unreadRecaps, ...props }: ComponentProps<typeof SettingsDialog> & {
  credits: AccountCreditsService;
  billingPreview: BillingPreviewService;
  promptSuggestions?: PromptSuggestionsService;
  unreadRecaps?: UnreadRecapsService;
}) {
  const { machineMinutes } = useSnapshot(credits.store);
  const { offered } = useSnapshot(billingPreview.store);
  return (
    <SettingsDialog
      {...props}
      minutesEnforced={machineMinutes !== null}
      withBillingFaq={render => <billingFaq.Component credits={credits}>{render}</billingFaq.Component>}
      promptSuggestionsSetting={promptSuggestions ? <PromptSuggestionsSetting service={promptSuggestions} /> : undefined}
      unreadRecapSetting={unreadRecaps ? <UnreadRecapSetting service={unreadRecaps} /> : undefined}
      billingPreviewSetting={offered ? <BillingPreviewSetting service={billingPreview} /> : undefined}
    />
  );
}

/** Account intents stay with the Root owner; this menu only owns its open state. */
export function AccountMenu({
  application,
  developerSettings,
  accountSettings,
  surface,
  onNavigateSurface,
  onPreloadSurface,
  onOpenAssistantSettings,
  onPreloadAssistantSettings,
  onOpenSignIn,
}: {
  application: DokodApplication;
  detail?: string;
  developerSettings?: ReactNode;
  accountSettings?: ReactNode;
  surface?: WorkbenchSurface;
  onNavigateSurface?(surface: WorkbenchSurface): void;
  onPreloadSurface?(
    surface: WorkbenchSurface,
    intent?: "hover" | "pointerdown",
  ): Promise<boolean | void> | boolean | void;
  onOpenAssistantSettings?(): void;
  onPreloadAssistantSettings?(): void;
  onOpenSignIn?(): void;
}) {
  const { t } = useDokodI18n();
  const { railCollapsed } = useWorkbenchShell();
  const state = useSnapshot(application.store);
  const [open, setOpen] = useState(false);
  const openRef = useRef(open);
  openRef.current = open;
  const openedByHoverRef = useRef(false);
  const pointerInTriggerRef = useRef(false);
  const pointerInContentRef = useRef(false);
  const hoverOpenTimerRef = useRef<number | undefined>(undefined);
  const hoverCloseTimerRef = useRef<number | undefined>(undefined);
  const pinningPointerDownEventRef = useRef<Event | null>(null);
  const pinningFocusTimerRef = useRef<number | undefined>(undefined);
  const pinningFocusRef = useRef(false);
  const pendingCenter = useRef<AccountCenterEntry | null>(null);
  const avatarInput = useRef<HTMLInputElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const cancelHoverOpen = useCallback(() => {
    window.clearTimeout(hoverOpenTimerRef.current);
    hoverOpenTimerRef.current = undefined;
  }, []);
  const cancelHoverClose = useCallback(() => {
    window.clearTimeout(hoverCloseTimerRef.current);
    hoverCloseTimerRef.current = undefined;
  }, []);
  const cancelHoverTimers = useCallback(() => {
    cancelHoverOpen();
    cancelHoverClose();
  }, [cancelHoverOpen, cancelHoverClose]);
  useEffect(() => () => {
    cancelHoverTimers();
    window.clearTimeout(pinningFocusTimerRef.current);
  }, [cancelHoverTimers]);
  const accountScope = application.accountScope;
  const account = accountScope?.account;
  const settings = accountScope?.container.invokeFunction(accessor => accessor.get(ISettings));
  // The application menu owns Cmd+, / Ctrl+,. This opens the dialog the rail button already opens.
  useEffect(() => {
    if (!settings || !accountScope) return;
    return onDesktopSettingsOpenRequested(() => {
      warmGeneralSettingsData(accountScope);
      accountScope.container.invokeFunction(accessor => accessor.get(ISettings)).setOpen(true);
    });
  }, [accountScope, settings]);
  const credits = application.accountScope?.container.invokeFunction(accessor => accessor.get(IAccountCredits));
  const billingPreview = application.accountScope?.container.invokeFunction(accessor => accessor.get(IBillingPreview));
  const promptSuggestions = application.accountScope?.container.invokeFunction(accessor => {
    try {
      return accessor.get(IPromptSuggestions);
    } catch {
      return undefined;
    }
  });
  const unreadRecaps = application.accountScope?.container.invokeFunction(accessor => {
    try {
      return accessor.get(IUnreadRecaps);
    } catch {
      return undefined;
    }
  });
  const profile = application.accountScope?.container.invokeFunction(accessor => accessor.get(IAccountProfile));
  const openCreditsUsage = () => {
    credits?.selectUsageTab("credits");
    onNavigateSurface?.("usage");
  };
  const warmCreditsMenu = () => { void accountCreditsMenu.preload().catch(() => undefined); };
  const applyOpenChange = useCallback((nextOpen: boolean, viaHover = false) => {
    cancelHoverTimers();
    if (nextOpen) {
      if (!openRef.current) {
        openedByHoverRef.current = viaHover;
        preloadAccountCenter();
        // Reads only what the plans page has not read yet; pointing at its entry reads regardless of the network.
        if (!shouldSkipBackgroundPreload()) credits?.preloadCenter("plan");
        if (application.accountScope) warmGeneralSettingsData(application.accountScope, false);
      } else if (!viaHover) {
        openedByHoverRef.current = false;
      }
    } else {
      pointerInContentRef.current = false;
    }
    openRef.current = nextOpen;
    setOpen(nextOpen);
  }, [application, cancelHoverTimers, credits]);
  const handleOpenChange = useCallback((nextOpen: boolean) => {
    applyOpenChange(nextOpen, false);
  }, [applyOpenChange]);
  const closeForCrop = useCallback(() => {
    applyOpenChange(false, false);
  }, [applyOpenChange]);
  const scheduleHoverClose = useCallback(() => {
    cancelHoverTimers();
    if (!openRef.current || !openedByHoverRef.current) return;
    hoverCloseTimerRef.current = window.setTimeout(() => {
      hoverCloseTimerRef.current = undefined;
      if (!openRef.current || !openedByHoverRef.current) return;
      if (pointerInTriggerRef.current || pointerInContentRef.current) return;
      try {
        if (triggerRef.current?.matches(":hover") || contentRef.current?.matches(":hover")) return;
      } catch {
        // Environments like jsdom do not support :hover matching.
      }
      applyOpenChange(false, false);
    }, ACCOUNT_MENU_HOVER_CLOSE_DELAY_MS);
  }, [applyOpenChange, cancelHoverTimers]);
  const openPendingCenter = useCallback((event: Event) => {
    const entry = pendingCenter.current;
    if (!entry) return;
    event.preventDefault();
    pendingCenter.current = null;
    triggerRef.current?.focus({ preventScroll: true });
    credits?.openCenter(entry, "account_menu");
  }, [credits]);
  const handleCloseAutoFocus = useCallback((event: Event) => {
    const wasOpenedByHover = openedByHoverRef.current;
    openedByHoverRef.current = false;
    if (pendingCenter.current) {
      openPendingCenter(event);
      return;
    }
    if (wasOpenedByHover) {
      event.preventDefault();
    }
  }, [openPendingCenter]);
  // Radix forwards the opening focus event to FocusScope, but only exposes the closing event in its menu types.
  const menuFocusHandlers = {
    onOpenAutoFocus(event: Event) {
      if (openedByHoverRef.current) event.preventDefault();
    },
    onCloseAutoFocus: handleCloseAutoFocus,
  };
  const error = state.logoutError || state.error;
  const isLoadError = !account && state.phase === "error";
  const isSignedOut = !account && state.phase === "signed-out";
  const isSessionExpired = isSignedOut && Boolean(error);
  const directSignIn = !account && !isLoadError;
  const guestTone: "default" | "signed-out" | "expired" | "error" = isLoadError
    ? "error"
    : isSessionExpired
      ? "expired"
      : isSignedOut
        ? "signed-out"
        : "default";
  const guestTitle = isLoadError
    ? t("common.account.loadFailedTitle")
    : isSessionExpired
      ? t("common.account.sessionExpiredTitle")
      : t("common.account.signedOut");
  const loadErrorSubtitle = error || t("common.requestErrors.defaultFallback");
  const displayName = account
    ? account.displayName || t("common.account.defaultName")
    : guestTitle;
  const busy = state.signingIn || state.signingOut;
  const directSignInDisabled =
    busy || state.phase === "loading" || (!onOpenSignIn && !state.loginUrl);
  const accountId = account?.id ?? "";
  const { copy: copyWithFeedback } = useCopyFeedback({
    copiedLabel: t("common.account.copiedAccountId"),
    failedLabel: t("common.account.copyAccountIdFailed"),
  });
  const copyAccountId = useCallback(
    (anchor: CopiedPopAnchor) => {
      if (!accountId) return;
      void copyWithFeedback(accountId, { anchor, playSound: true });
    },
    [accountId, copyWithFeedback],
  );
  const handleAvatarContextMenu = useCallback((event: ReactMouseEvent<HTMLElement>) => {
    if (!accountId) return;
    event.preventDefault();
    event.stopPropagation();
    // Closing the menu unmounts its header avatar, so keep the pointer spot.
    const rect = event.currentTarget.getBoundingClientRect();
    applyOpenChange(false, false);
    copyAccountId({ x: rect.left + rect.width / 2, y: rect.top });
  }, [accountId, applyOpenChange, copyAccountId]);
  const triggerBody = (
    <>
      <span className="dokod-rail-account-trigger__avatar" aria-hidden="true" onContextMenu={handleAvatarContextMenu}>
        {account ? (
          profile ? (
            <AccountProfileAvatar service={profile} />
          ) : (
            <Avatar
              label={displayName}
              src={account.avatarUrl || undefined}
              size={28}
            />
          )
        ) : (
          <span
            className="dokod-account-guest-avatar dokod-account-guest-avatar--sm"
            data-tone={guestTone}
          >
            {isLoadError ? (
              <WarningLinedIcon aria-hidden="true" size={14} />
            ) : (
              <UserRoundLinedIcon aria-hidden="true" size={14} />
            )}
            {guestTone !== "default" ? (
              <span className="dokod-account-guest-avatar__dot" aria-hidden="true" />
            ) : null}
          </span>
        )}
      </span>
      {!railCollapsed && account && credits ? <AccountTierLabel service={credits} /> : null}
      {!account ? (
        <span className="dokod-rail-account-trigger__name truncate">
          {displayName}
        </span>
      ) : null}
    </>
  );
  if (directSignIn) {
    return (
      <Button
        ref={triggerRef}
        type="button"
        aria-label={isSessionExpired ? t("common.account.reSignIn") : t("common.account.signIn")}
        variant="ghost"
        size="lg"
        disabled={directSignInDisabled}
        onPointerEnter={() => { if (onOpenSignIn) void signInModal.preload().catch(() => undefined); }}
        onFocus={() => { if (onOpenSignIn) void signInModal.preload().catch(() => undefined); }}
        className="dokod-rail-account-trigger"
        onClick={() => {
          if (onOpenSignIn) {
            onOpenSignIn();
            return;
          }
          void application.startLogin();
        }}
      >
        {triggerBody}
      </Button>
    );
  }
  return (
    <><DropdownMenu open={open} onOpenChange={handleOpenChange}>
      <DropdownMenuTrigger asChild>
        <Button
          ref={triggerRef}
          aria-label={t("common.account.openMenuAriaLabel")}
          variant="ghost"
          size="lg"
          onPointerEnter={(event) => {
            warmCreditsMenu();
            if (event.pointerType !== "mouse" || event.buttons !== 0) return;
            pointerInTriggerRef.current = true;
            cancelHoverClose();
            if (openRef.current || hoverOpenTimerRef.current !== undefined) return;
            hoverOpenTimerRef.current = window.setTimeout(() => {
              hoverOpenTimerRef.current = undefined;
              if (!pointerInTriggerRef.current || openRef.current) return;
              applyOpenChange(true, true);
            }, ACCOUNT_MENU_HOVER_OPEN_DELAY_MS);
          }}
          onPointerLeave={(event) => {
            if (event.pointerType !== "mouse") return;
            pointerInTriggerRef.current = false;
            cancelHoverOpen();
            scheduleHoverClose();
          }}
          onPointerDown={(event) => {
            if (event.button !== 0 || event.ctrlKey) return;
            cancelHoverTimers();
            if (openRef.current && openedByHoverRef.current) {
              // Clicking while already open from hover pins the menu open instead of closing it.
              event.preventDefault();
              openedByHoverRef.current = false;
              pinningPointerDownEventRef.current = event.nativeEvent;
              pinningFocusRef.current = true;
              window.clearTimeout(pinningFocusTimerRef.current);
              pinningFocusTimerRef.current = window.setTimeout(() => {
                pinningPointerDownEventRef.current = null;
                pinningFocusRef.current = false;
                pinningFocusTimerRef.current = undefined;
              }, 0);
              return;
            }
            openedByHoverRef.current = false;
          }}
          onKeyDown={(event) => {
            if (event.key !== "Enter" && event.key !== " " && event.key !== "ArrowDown") return;
            cancelHoverTimers();
            if (openRef.current && openedByHoverRef.current) {
              event.preventDefault();
              openedByHoverRef.current = false;
              contentRef.current?.focus({ preventScroll: true });
              return;
            }
            openedByHoverRef.current = false;
          }}
          onFocus={warmCreditsMenu}
          data-signed-in={account ? "true" : undefined}
          className="dokod-rail-account-trigger"
        >
          {triggerBody}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        ref={contentRef}
        mobilePresentation="anchored"
        align="start"
        side="top"
        sideOffset={8}
        collisionPadding={12}
        className="dokod-account-menu"
        style={HOVER_OPEN_STYLE}
        onPointerEnter={(event) => {
          if (event.pointerType !== "mouse") return;
          pointerInContentRef.current = true;
          cancelHoverClose();
        }}
        onPointerLeave={(event) => {
          if (event.pointerType !== "mouse") return;
          pointerInContentRef.current = false;
          scheduleHoverClose();
        }}
        {...menuFocusHandlers}
        onPointerDownOutside={(event) => {
          if (
            pinningPointerDownEventRef.current &&
            event.detail.originalEvent === pinningPointerDownEventRef.current
          ) {
            pinningPointerDownEventRef.current = null;
            event.preventDefault();
          }
        }}
        onFocusOutside={(event) => {
          const target = event.detail.originalEvent.target;
          if (
            pinningFocusRef.current &&
            target instanceof Node &&
            triggerRef.current?.contains(target)
          ) {
            event.preventDefault();
          }
        }}
      >
        {account ? (
          <>
            {(() => {
              const signOutLabel = state.signingOut
                ? t("common.account.signingOut")
                : t("common.actions.signOut");
              const signOutAction = (
                <button
                  type="button"
                  className="dokod-account-signout-btn"
                  data-testid="account-profile-sign-out"
                  data-signing-out={state.signingOut ? "true" : undefined}
                  aria-label={signOutLabel}
                  disabled={busy}
                  onClick={() => {
                    void application.logout();
                  }}
                >
                  <SignOutIcon aria-hidden="true" size={15} className="shrink-0" />
                  <span className="dokod-account-signout-btn__label">
                    <span className="dokod-account-signout-btn__label-inner">{signOutLabel}</span>
                  </span>
                </button>
              );
              return profile ? (
                <AccountProfileHeader
                  service={profile}
                  onChoose={() => avatarInput.current?.click()}
                  onAvatarContextMenu={handleAvatarContextMenu}
                  trailingAction={signOutAction}
                />
              ) : (
                <div className="dokod-account-profile-row flex items-center gap-3 px-3 py-3">
                  <Avatar
                    label={displayName}
                    src={account.avatarUrl || undefined}
                    size={40}
                    onContextMenu={handleAvatarContextMenu}
                  />
                  <div className="min-w-0 flex-1">
                    <p className="truncate type-small-strong">{displayName}</p>
                    <p className="type-meta text-[var(--text-tertiary)]">
                      {t("common.account.defaultName")}
                    </p>
                  </div>
                  {signOutAction}
                </div>
              );
            })()}
            {error ? (
              <p
                role="alert"
                className="break-words px-3 py-2 type-small text-[var(--text-secondary)]"
              >
                {error}
              </p>
            ) : null}
            {credits ? (
              <Suspense fallback={<DropdownMenuSeparator />}>
                <accountCreditsMenu.Component
                  service={credits}
                  onOpenCenter={(entry) => {
                    pendingCenter.current = entry;
                  }}
                  onOpenUsage={openCreditsUsage}
                  onPreloadUsage={() => { void onPreloadSurface?.("usage", "hover"); }}
                />
              </Suspense>
            ) : <DropdownMenuSeparator />}
            {settings ? (
              <AccountMenuNavigationItems
                settings={settings}
                surface={surface}
                onNavigateSurface={onNavigateSurface}
                onPreloadSurface={onPreloadSurface}
              />
            ) : null}
            {ACCOUNT_MENU_COMMUNITY_LINKS.map(({ id, label, href, Icon }) => {
              const starRepoUrl = id === "github" ? resolveGitHubStarRepoUrl() : null;
              const resolvedHref = starRepoUrl ?? href;
              const resolvedLabel = starRepoUrl ? t("common.githubStarPrompt.menuAction") : label;
              return (
                <DropdownMenuItem key={id} asChild>
                  <a
                    href={resolvedHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    data-open-external
                    onClick={starRepoUrl ? () => { markGitHubStarred(account.id); } : undefined}
                  >
                    <Icon aria-hidden="true" size={18} />
                    {resolvedLabel}
                    <ArrowUpRightIcon aria-hidden="true" size={16} className="ml-auto text-[var(--text-tertiary)]" />
                  </a>
                </DropdownMenuItem>
              );
            })}
            <DropdownMenuItem asChild>
              <a href={websiteUrl()} target="_blank" rel="noopener noreferrer" data-open-external>
                <WebIcon aria-hidden="true" size={18} />
                {t("common.account.website")}
                <ArrowUpRightIcon aria-hidden="true" size={16} className="ml-auto text-[var(--text-tertiary)]" />
              </a>
            </DropdownMenuItem>
          </>
        ) : (
          <>
            <div className="dokod-account-guest-header">
              <span
                className="dokod-account-guest-avatar dokod-account-guest-avatar--md"
                data-tone="error"
                aria-hidden="true"
              >
                <WarningLinedIcon aria-hidden="true" size={18} />
                <span className="dokod-account-guest-avatar__dot" aria-hidden="true" />
              </span>
              <div className="dokod-account-guest-copy">
                <div className="dokod-account-guest-title-row">
                  <p className="dokod-account-guest-title truncate">{guestTitle}</p>
                </div>
                <p
                  role="alert"
                  className="dokod-account-guest-sub dokod-account-guest-sub--error"
                >
                  {loadErrorSubtitle}
                </p>
              </div>
            </div>
            <div className="dokod-account-guest-actions">
              <DropdownMenuItem
                className="dokod-account-menu__cta"
                disabled={busy}
                onSelect={(event) => {
                  event.preventDefault();
                  void application.refresh();
                }}
              >
                <RefreshIcon aria-hidden="true" size={15} />
                <span>{t("common.actions.retry")}</span>
              </DropdownMenuItem>
            </div>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
      {account && credits && (
        <AccountCenterGate
          key={account.id}
          credits={credits}
          onUsage={openCreditsUsage}
          owner={{
            name: displayName,
            avatar: profile
              ? <AccountProfileAvatar service={profile} size={28} />
              : <Avatar label={displayName} src={account.avatarUrl || undefined} size={28} />,
          }}
        />
      )}
      {settings && credits && billingPreview ? (
        <AccountSettingsDialog
          service={settings}
          credits={credits}
          billingPreview={billingPreview}
          promptSuggestions={promptSuggestions}
          unreadRecaps={unreadRecaps}
          accountSettings={accountSettings}
          developerSettings={developerSettings}
          assistantSettingsIcon={
            onOpenAssistantSettings
              ? <DokoSettingsIcon size={15} />
              : undefined
          }
          onOpenAssistantSettings={onOpenAssistantSettings}
          onPreloadAssistantSettings={onPreloadAssistantSettings}
        />
      ) : null}
      {profile ? <AccountAvatarEditor service={profile} input={avatarInput} onCropOpen={closeForCrop} /> : null}
    </>
  );
}
