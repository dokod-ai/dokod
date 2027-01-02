import { Fragment, Suspense, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent, type ReactNode } from "react";
import { isImeKeyboardEvent } from "@dokod/ui-system/utils";
import { useSnapshot } from "valtio";
import { CopyStateIcon } from "@dokod/ui-system/components/copy-feedback";
import { useCopyFeedback } from "../../../shared/useCopyFeedback";
import { Button } from "@dokod/ui-system/components/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@dokod/ui-system/components/dialog";
import { SegmentBar } from "@dokod/ui-system/components/segment-bar";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@dokod/ui-system/components/select";
import { Skeleton } from "@dokod/ui-system/components/skeleton";
import { toast } from "@dokod/ui-system/components/sonner";
import { Switch } from "@dokod/ui-system/components/switch";
import { ChevronRightIcon } from "@dokod/ui-system/icons/linear-icons";
import {
  AppWindowIcon,
  AskLinedIcon,
  CheckIcon,
  CopyIcon,
  FileCodeIcon,
  KeyboardIcon,
  MessageSquareTextIcon,
  SlidersLinedIcon,
  UndoIcon,
} from "@dokod/ui-system/icons/system-icons";
import { DokoSettingsIcon } from "../../../shared/WorkbenchSurfaceIcons";
import { playTaskCompletionSound, playUiSound } from "@dokod/ui-system/sound";
import { ConfirmPopover } from "../../../shared/ConfirmPopover";
import { desktopCacheClear } from "../../../shared/desktopShell";
import { preloadableLazy } from "../../../shared/preloadableLazy";
import { SurfaceErrorBoundary } from "../../../shared/SurfaceErrorBoundary";
import { VoiceInputSetting } from "../../../shared/voiceInput/VoiceInputSetting";
import { useDelayedLoading } from "../../../shared/useDelayedLoading";
import { useSettingsNavigation } from "../../../shared/useSettingsNavigation";
import {
  isGitHubStarPreviewVisible,
  setGitHubStarPreviewVisible,
  subscribeGitHubStarPreview,
} from "../../../shared/githubStarPrompt";
import {
  dokodLocaleRegistry,
  useDokodI18n,
  type DokodLocale,
} from "../../../i18n";
import { WorkbenchError } from "../../../shared/WorkbenchError";
import { CallVoiceSetting } from "./CallVoiceSetting";
import {
  type Preferences,
  type SettingsSection,
  type SettingsService,
} from "../contract";
import type { ExtraFaqItem } from "./SettingsFaqPanel";

const workbenchEntries = preloadableLazy(() =>
  import("./WorkbenchEntriesSetting").then(mod => ({ default: mod.WorkbenchEntriesSetting })),
);

const keyboardShortcuts = preloadableLazy(() =>
  import("../../../shared/KeyboardShortcutsDialog").then(mod => ({ default: mod.KeyboardShortcutsContent })),
);

export function preloadKeyboardShortcuts() {
  void keyboardShortcuts.preload().catch(() => undefined);
}

let preloadFaqResources: typeof import("./settingsFaqResources").preloadSettingsFaq | undefined;
const { Component: SettingsFaq, preload: preloadFaq } = preloadableLazy(async () => {
  const faq = await import("./settingsFaqResources");
  preloadFaqResources = faq.preloadSettingsFaq;
  return faq;
});

type SegmentPreferenceKey =
  | "theme"
  | "transcriptSize"
  | "transcriptWidth"
  | "assistantMessageStyle";

interface SegmentPreferenceRow<K extends SegmentPreferenceKey = SegmentPreferenceKey> {
  readonly key: K;
  readonly labelKey: Parameters<ReturnType<typeof useDokodI18n>["t"]>[0];
  readonly descriptionKey?: Parameters<ReturnType<typeof useDokodI18n>["t"]>[0];
  readonly options: ReadonlyArray<{
    readonly value: string;
    readonly labelKey: Parameters<ReturnType<typeof useDokodI18n>["t"]>[0];
  }>;
}

const generalDisplayRows: ReadonlyArray<SegmentPreferenceRow<"theme" | "transcriptSize" | "transcriptWidth">> = [
  {
    key: "theme",
    labelKey: "settings.appearance.label",
    options: [
      { value: "light", labelKey: "settings.appearance.light" },
      { value: "dark", labelKey: "settings.appearance.dark" },
      { value: "system", labelKey: "settings.appearance.system" },
    ],
  },
  {
    key: "transcriptSize",
    labelKey: "settings.transcriptSize.label",
    options: [
      { value: "small", labelKey: "settings.transcriptSize.small" },
      { value: "medium", labelKey: "settings.transcriptSize.medium" },
      { value: "large", labelKey: "settings.transcriptSize.large" },
    ],
  },
  {
    key: "transcriptWidth",
    labelKey: "settings.transcriptWidth.label",
    options: [
      { value: "narrow", labelKey: "settings.transcriptWidth.narrow" },
      { value: "medium", labelKey: "settings.transcriptWidth.medium" },
      { value: "wide", labelKey: "settings.transcriptWidth.wide" },
    ],
  },
];

const messageStyleRows: ReadonlyArray<SegmentPreferenceRow<"assistantMessageStyle">> = [
  {
    key: "assistantMessageStyle",
    labelKey: "settings.assistantMessageStyle.label",
    descriptionKey: "settings.assistantMessageStyle.description",
    options: [
      { value: "bubbles", labelKey: "settings.assistantMessageStyle.bubbles" },
      { value: "plain", labelKey: "settings.assistantMessageStyle.plain" },
    ],
  },
];

interface SettingsTabItem {
  readonly id: SettingsSection;
  readonly label: string;
  readonly icon: ReactNode;
  readonly separatorBefore?: boolean;
  readonly onPreload?: () => void;
}

function SettingsNavList({
  open,
  ariaLabel,
  tabs,
  activeSection,
  tabRefs,
  onSelect,
  onKeyDown,
}: {
  readonly open: boolean;
  readonly ariaLabel: string;
  readonly tabs: readonly SettingsTabItem[];
  readonly activeSection: SettingsSection;
  readonly tabRefs: React.MutableRefObject<Partial<Record<SettingsSection, HTMLButtonElement | null>>>;
  onSelect(section: SettingsSection): void;
  onKeyDown(event: KeyboardEvent<HTMLButtonElement>, index: number): void;
}) {
  const navIndicator = useSettingsNavigation(
    activeSection,
    `${open ? "1" : "0"}|${tabs.map(tab => tab.id).join(",")}`,
    tabRefs,
  );
  return (
    <div
      ref={navIndicator.containerRef}
      role="tablist"
      aria-label={ariaLabel}
      aria-orientation={navIndicator.orientation}
      className="dokod-settings-nav-list"
    >
      <span
        ref={navIndicator.indicatorRef}
        aria-hidden="true"
        className="dokod-settings-nav-indicator dokod-sliding-indicator"
      />
      {tabs.map((tab, index) => {
        const active = tab.id === activeSection;
        return (
          <Fragment key={tab.id}>
            {tab.separatorBefore ? (
              <div role="separator" aria-hidden className="dokod-settings-nav-divider" />
            ) : null}
            <button
              ref={node => { tabRefs.current[tab.id] = node; }}
              type="button"
              role="tab"
              id={`settings-tab-${tab.id}`}
              aria-selected={active}
              aria-controls={`settings-panel-${tab.id}`}
              tabIndex={active ? 0 : -1}
              data-active={active ? "true" : "false"}
              data-indicator-key={tab.id}
              className="dokod-settings-nav-item"
              onPointerEnter={tab.onPreload}
              onFocus={tab.onPreload}
              onClick={() => onSelect(tab.id)}
              onKeyDown={event => onKeyDown(event, index)}
            >
              <span className="dokod-settings-nav-item-icon">{tab.icon}</span>
              <span className="truncate">{tab.label}</span>
            </button>
          </Fragment>
        );
      })}
    </div>
  );
}

export function NotificationSetting({ notifications }: Pick<SettingsService, "notifications">) {
  const { t } = useDokodI18n();
  const state = useSnapshot(notifications.store);
  const { copy, copied } = useCopyFeedback();
  const blocked = state.permission === "denied";
  const unsupported = state.permission === "unsupported";
  const waiting = !unsupported && state.preferred && !state.enabled;
  const url = blocked ? notifications.settingsUrl : null;
  const hasActions = Boolean(url || waiting);
  const description = unsupported ? t("settings.notifications.unsupported")
    : blocked ? t(waiting ? "settings.notifications.deniedPending" : "settings.notifications.denied")
    : waiting ? t("settings.notifications.pending")
    : t("settings.notifications.description");
  return (
    <div className="dokod-settings-row">
      <div className="min-w-0">
        <p id="setting-notifications" className="type-small-strong">{t("settings.notifications.label")}</p>
        <p id="setting-notifications-description" className="mt-1 type-meta text-[var(--text-tertiary)]" aria-live="polite">
          {description}
        </p>
        {state.error && (
          <WorkbenchError layout="compact" className="mt-1.5" message={t(`settings.errors.${state.error}`)} />
        )}
        {hasActions && (
          <div className="mt-2 flex flex-wrap items-center gap-2">
            {url && (
              <Button
                className="max-w-full"
                type="button"
                variant="outline"
                size="xs"
                onClick={event => void copy(url, { anchor: event.currentTarget })}
              >
                <CopyStateIcon copied={copied} idleIcon={<CopyIcon aria-hidden size={12} />} copiedIcon={<CheckIcon aria-hidden size={12} />} />
                <span className="truncate">{t("settings.notifications.copy")}</span>
              </Button>
            )}
            {waiting && (
              <Button
                type="button"
                variant="secondary"
                size="xs"
                onClick={() => void notifications.setEnabled(false)}
              >
                {t("settings.notifications.cancelPending")}
              </Button>
            )}
          </div>
        )}
      </div>
      <Switch
        aria-labelledby="setting-notifications"
        aria-describedby="setting-notifications-description"
        className={hasActions ? "self-start mt-0.5" : undefined}
        loading={state.requesting}
        disabled={unsupported || (blocked && waiting)}
        checked={state.enabled}
        onCheckedChange={checked => void notifications.setEnabled(checked)}
      />
    </div>
  );
}

function ShortcutsResetAllAction({ service }: { service: SettingsService }) {
  const { t } = useDokodI18n();
  const { ready, preferences } = useSnapshot(service.store);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const hasOverrides = Object.keys(preferences.shortcuts).length > 0;
  const resetLabel = t("common.shortcuts.resetAll");
  return (
    <ConfirmPopover
      open={confirmOpen}
      onOpenChange={setConfirmOpen}
      title={resetLabel}
      confirmLabel={t("common.actions.confirm")}
      cancelLabel={t("common.actions.cancel")}
      onConfirm={() => {
        service.update("shortcuts", {});
        setConfirmOpen(false);
      }}
      trigger={
        <Button
          type="button"
          size="sm"
          variant="ghost"
          className="-my-0.5 shrink-0 px-2 text-[var(--text-link)]"
          disabled={!ready || !hasOverrides}
        >
          <UndoIcon aria-hidden className="size-3.5" />
          {resetLabel}
        </Button>
      }
    />
  );
}

export function SettingsDialog({
  service,
  signedOut = false,
  minutesEnforced = false,
  withBillingFaq,
  accountSettings,
  promptSuggestionsSetting,
  unreadRecapSetting,
  billingPreviewSetting,
  developerSettings,
  assistantSettingsIcon,
  renderAssistantAvatar,
  onOpenAssistantSettings,
  onPreloadAssistantSettings,
}: {
  service: SettingsService;
  signedOut?: boolean;
  /** Machine minutes limit the account now, which the FAQ explains. */
  minutesEnforced?: boolean;
  withBillingFaq?: (render: (items: readonly ExtraFaqItem[], footer: ReactNode) => ReactNode) => ReactNode;
  accountSettings?: ReactNode;
  /** The account-level next-prompt suggestion toggle in Messages settings. */
  promptSuggestionsSetting?: ReactNode;
  unreadRecapSetting?: ReactNode;
  /** The BillingPreview row of the Developer section, while the account can choose it. */
  billingPreviewSetting?: ReactNode;
  developerSettings?: ReactNode;
  assistantSettingsIcon?: ReactNode;
  renderAssistantAvatar: (size: number) => ReactNode;
  onOpenAssistantSettings?: () => void;
  onPreloadAssistantSettings?: () => void;
}) {
  const { locale, setLocale, t } = useDokodI18n();
  const state = useSnapshot(service.store);
  const githubStarPreview = useSyncExternalStore(
    subscribeGitHubStarPreview,
    isGitHubStarPreviewVisible,
    () => false,
  );
  const tabRefs = useRef<Partial<Record<SettingsSection, HTMLButtonElement | null>>>({});
  const paneBodyRef = useRef<HTMLDivElement>(null);

  const [settledFaqLocale, setSettledFaqLocale] = useState<DokodLocale>();
  const lastSection = useRef(state.section);
  const warmFaq = () => {
    const ready = preloadFaqResources?.(locale)
      ?? preloadFaq().then(() => preloadFaqResources?.(locale));
    // Let the local error boundary handle a failed preload when FAQ is shown.
    return ready.catch(() => undefined);
  };

  useEffect(() => {
    if (!state.open) return;
    if (!signedOut) preloadKeyboardShortcuts();
    let cancelled = false;
    void warmFaq().then(() => {
      if (!cancelled) setSettledFaqLocale(locale);
    });
    onPreloadAssistantSettings?.();
    return () => { cancelled = true; };
  }, [state.open, locale, signedOut]);

  const tabs: SettingsTabItem[] = [
    {
      id: "general",
      label: t("settings.sections.general"),
      icon: <SlidersLinedIcon aria-hidden size={15} />,
    },
    {
      id: "features",
      onPreload: () => { void workbenchEntries.preload().catch(() => undefined); },
      label: t("settings.sections.features"),
      icon: <AppWindowIcon aria-hidden size={15} />,
    },
    {
      id: "appearance",
      label: t("settings.sections.appearance"),
      icon: <MessageSquareTextIcon aria-hidden size={15} />,
    },
    ...(!signedOut
      ? [
          {
            id: "shortcuts" as const,
            onPreload: preloadKeyboardShortcuts,
            label: t("common.shortcuts.triggerLabel"),
            icon: <KeyboardIcon aria-hidden size={15} />,
          },
        ]
      : []),
    {
      id: "faq" as const,
      label: t("settings.sections.faq"),
      onPreload: warmFaq,
      icon: <AskLinedIcon aria-hidden size={15} />,
    },
    ...(state.developerUnlocked
      ? [
          {
            id: "developer" as const,
            label: t("settings.sections.developer"),
            icon: <FileCodeIcon aria-hidden size={15} />,
            separatorBefore: true,
          },
        ]
      : []),
  ];

  // A new Suspense boundary commits its fallback even for a nearly complete preload.
  // Keep the current pane until FAQ is ready, with the usual fallback for slow loads.
  const waitingForFaq = state.section === "faq" && settledFaqLocale !== locale;
  const slowFaq = useDelayedLoading(waitingForFaq);
  const section = waitingForFaq && !slowFaq ? lastSection.current : state.section;
  const activeSection: SettingsSection = tabs.some(tab => tab.id === section)
    ? section
    : "general";
  const activeTab = tabs.find(tab => tab.id === activeSection) ?? tabs[0]!;
  useLayoutEffect(() => {
    lastSection.current = activeSection;
    if (state.open && paneBodyRef.current && paneBodyRef.current.scrollTop !== 0) {
      paneBodyRef.current.scrollTop = 0;
    }
  }, [activeSection, state.open]);

  const selectSection = (next: SettingsSection) => {
    if (next === "faq") void warmFaq();
    if (next !== activeSection) {
      playUiSound("tick");
    }
    service.setSection(next);
  };

  const handleTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    if (event.defaultPrevented || isImeKeyboardEvent(event)) return;
    let targetIndex: number | null = null;
    if (event.key === "ArrowDown" || event.key === "ArrowRight") {
      targetIndex = (index + 1) % tabs.length;
    } else if (event.key === "ArrowUp" || event.key === "ArrowLeft") {
      targetIndex = (index - 1 + tabs.length) % tabs.length;
    } else if (event.key === "Home") {
      targetIndex = 0;
    } else if (event.key === "End") {
      targetIndex = tabs.length - 1;
    }
    if (targetIndex === null) return;
    event.preventDefault();
    const target = tabs[targetIndex];
    if (!target) return;
    selectSection(target.id);
    tabRefs.current[target.id]?.focus();
  };

  const faqSkeleton = <Skeleton className="h-72 rounded-[var(--radius-card)]" />;
  return <Dialog open={state.open} onOpenChange={open => service.setOpen(open)}>
    <DialogContent
      closeLabel={t("settings.closeLabel")}
      className="dokod-dialog dokod-settings-dialog flex gap-0 p-0"
      // A refusal in a dialog can open Settings over it: dim that dialog too.
      overlayClassName="z-[var(--z-dialog)]!"
      onOpenAutoFocus={event => {
        event.preventDefault();
        (event.currentTarget as HTMLElement | null)?.focus({ preventScroll: true });
      }}
    >
      <aside className="dokod-settings-nav">
        <p
          className="dokod-settings-nav-title"
          onClick={() => {
            if (service.tapTitle()) {
              playUiSound("tick");
            }
          }}
        >
          {t("settings.title")}
        </p>
        <SettingsNavList
          open={state.open}
          ariaLabel={t("settings.tabsAria")}
          tabs={tabs}
          activeSection={activeSection}
          tabRefs={tabRefs}
          onSelect={selectSection}
          onKeyDown={handleTabKeyDown}
        />
        {onOpenAssistantSettings ? (
          <div className="dokod-settings-nav-footer">
            <div role="separator" aria-hidden className="dokod-settings-nav-divider" />
            <button
              type="button"
              className="dokod-settings-nav-item w-full"
              onMouseEnter={onPreloadAssistantSettings}
              onFocus={onPreloadAssistantSettings}
              onPointerDown={onPreloadAssistantSettings}
              onClick={() => {
                playUiSound("tick");
                service.setOpen(false);
                onOpenAssistantSettings();
              }}
            >
              <span className="dokod-settings-nav-item-icon">
                {assistantSettingsIcon ?? <DokoSettingsIcon size={15} />}
              </span>
              <span className="min-w-0 flex-1 truncate">{t("settings.assistantLink.label")}</span>
              <ChevronRightIcon aria-hidden size={13} className="shrink-0 opacity-60" />
            </button>
          </div>
        ) : null}
      </aside>

      <div className="dokod-settings-main">
        <DialogHeader className="dokod-settings-pane-header">
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <DialogTitle>{activeTab.label}</DialogTitle>
              <DialogDescription className="sr-only">{activeTab.label}</DialogDescription>
            </div>
            {activeSection === "shortcuts" ? (
              <ShortcutsResetAllAction service={service} />
            ) : null}
          </div>
        </DialogHeader>

        <div
          ref={paneBodyRef}
          role="tabpanel"
          id={`settings-panel-${activeSection}`}
          aria-labelledby={`settings-tab-${activeSection}`}
          className="dokod-settings-pane-body"
        >
          <div key={activeSection}>
          {activeSection === "general" ? (
            <div className="flex flex-col gap-5">
              <div className="dokod-settings-card">
                <div className="dokod-settings-row">
                  <div className="min-w-0">
                    <p id="setting-language" className="type-small-strong">{t("settings.language.label")}</p>
                    <p className="mt-1 type-meta text-[var(--text-tertiary)]">{t("settings.language.description")}</p>
                  </div>
                  <Select
                    value={locale}
                    onValueChange={value => {
                      void setLocale(value as DokodLocale).catch((error) => {
                        console.error("[dokod] Failed to switch locale:", error);
                      });
                    }}
                  >
                    <SelectTrigger
                      aria-labelledby="setting-language"
                      size="md"
                      className="dokod-settings-field"
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent align="end">
                      {dokodLocaleRegistry.map(entry => (
                        <SelectItem key={entry.code} value={entry.code}>
                          <span lang={entry.code}>{entry.nativeName}</span>
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                {accountSettings}

                <VoiceInputSetting />
                {!signedOut && <CallVoiceSetting service={service} />}

                {generalDisplayRows.map(field => (
                  <div key={field.key} className="dokod-settings-row">
                    <div className="min-w-0">
                      <p id={`setting-${field.key}`} className="type-small-strong">{t(field.labelKey)}</p>
                      {field.descriptionKey ? (
                        <p className="mt-1 type-meta text-[var(--text-tertiary)]">{t(field.descriptionKey)}</p>
                      ) : null}
                    </div>
                    <SegmentBar
                      ariaLabel={t(field.labelKey)}
                      size="compact"
                      className="dokod-settings-field"
                      value={state.preferences[field.key]}
                      segments={field.options.map(option => ({
                        value: option.value,
                        label: t(option.labelKey),
                        disabled: !state.ready,
                      }))}
                      onValueChange={value => {
                        if (state.ready) service.update(field.key, value as Preferences[typeof field.key]);
                      }}
                    />
                  </div>
                ))}

              </div>
            </div>
          ) : activeSection === "features" ? (
            <div className="flex flex-col gap-5">
              <SurfaceErrorBoundary>
                <Suspense fallback={faqSkeleton}>
                  <workbenchEntries.Component
                    service={service}
                    signedOut={signedOut}
                    renderAssistantAvatar={renderAssistantAvatar}
                  />
                </Suspense>
              </SurfaceErrorBoundary>
            </div>
          ) : activeSection === "appearance" ? (
            <div className="flex flex-col gap-5">
              <div className="dokod-settings-card">
                {messageStyleRows.map(field => (
                  <div key={field.key} className="dokod-settings-row">
                    <div className="min-w-0">
                      <p id={`setting-${field.key}`} className="type-small-strong">{t(field.labelKey)}</p>
                      {field.descriptionKey ? (
                        <p className="mt-1 type-meta text-[var(--text-tertiary)]">{t(field.descriptionKey)}</p>
                      ) : null}
                    </div>
                    <SegmentBar
                      ariaLabel={t(field.labelKey)}
                      size="compact"
                      className="dokod-settings-field"
                      value={state.preferences[field.key]}
                      segments={field.options.map(option => ({
                        value: option.value,
                        label: t(option.labelKey),
                        disabled: !state.ready,
                      }))}
                      onValueChange={value => {
                        if (state.ready) service.update(field.key, value as Preferences[typeof field.key]);
                      }}
                    />
                  </div>
                ))}

                {!signedOut && promptSuggestionsSetting}
                {!signedOut && unreadRecapSetting}

                <div className="dokod-settings-row">
                  <div className="min-w-0">
                    <p id="setting-uiSound" className="type-small-strong">{t("settings.uiSound.label")}</p>
                    <p className="mt-1 type-meta text-[var(--text-tertiary)]">{t("settings.uiSound.description")}</p>
                  </div>
                  <Switch
                    aria-labelledby="setting-uiSound"
                    disabled={!state.ready}
                    checked={state.preferences.uiSoundEnabled}
                    onCheckedChange={checked => {
                      if (!state.ready) return;
                      service.update("uiSoundEnabled", checked);
                      if (checked) {
                        playUiSound("lever", { force: true });
                      }
                    }}
                  />
                </div>

                <div className="dokod-settings-row">
                  <div className="min-w-0">
                    <p id="setting-taskCompletionSound" className="type-small-strong">{t("settings.taskCompletionSound.label")}</p>
                    <p className="mt-1 type-meta text-[var(--text-tertiary)]">{t("settings.taskCompletionSound.description")}</p>
                  </div>
                  <Switch
                    aria-labelledby="setting-taskCompletionSound"
                    disabled={!state.ready}
                    sound={state.preferences.taskCompletionSoundEnabled}
                    checked={state.preferences.taskCompletionSoundEnabled}
                    onCheckedChange={checked => {
                      if (!state.ready) return;
                      service.update("taskCompletionSoundEnabled", checked);
                      if (checked) {
                        playTaskCompletionSound({ force: true });
                      }
                    }}
                  />
                </div>

                {!signedOut && <NotificationSetting notifications={service.notifications} />}
              </div>
            </div>
          ) : activeSection === "shortcuts" ? (
            <SurfaceErrorBoundary onRetry={preloadKeyboardShortcuts}>
              <Suspense fallback={null}>
                <keyboardShortcuts.Component service={service} />
              </Suspense>
            </SurfaceErrorBoundary>
          ) : activeSection === "faq" ? (
            <SurfaceErrorBoundary resetKey={locale} onRetry={warmFaq}>
              <Suspense fallback={faqSkeleton}>
                {waitingForFaq ? slowFaq && faqSkeleton : (
                  withBillingFaq ? withBillingFaq((items, footer) => (
                    <SettingsFaq locale={locale} minutesEnforced={minutesEnforced} costExtraItems={items} costFooter={footer} />
                  )) : <SettingsFaq locale={locale} minutesEnforced={minutesEnforced} />
                )}
              </Suspense>
            </SurfaceErrorBoundary>
          ) : activeSection === "developer" ? (
            <div className="flex flex-col gap-5">
              <div className="dokod-settings-card">
                {billingPreviewSetting}
                <div className="dokod-settings-row">
                  <div className="min-w-0">
                    <p id="setting-detailedUsage" className="type-small-strong">
                      {t("settings.detailedUsage.label")}
                    </p>
                    <p id="setting-detailedUsage-description" className="mt-1 type-meta text-[var(--text-tertiary)]">
                      {t("settings.detailedUsage.description")}
                    </p>
                  </div>
                  <Switch
                    aria-labelledby="setting-detailedUsage"
                    aria-describedby="setting-detailedUsage-description"
                    disabled={!state.ready}
                    checked={state.preferences.showDetailedUsage}
                    onCheckedChange={checked => {
                      if (state.ready) service.update("showDetailedUsage", checked);
                    }}
                  />
                </div>
                <div className="dokod-settings-row">
                  <div className="min-w-0">
                    <p id="setting-assistantLastScreenCacheClear" className="type-small-strong">
                      {t("settings.assistantLastScreenCache.clearLabel")}
                    </p>
                    <p className="mt-1 type-meta text-[var(--text-tertiary)]">
                      {t("settings.assistantLastScreenCache.clearDescription")}
                    </p>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="shrink-0"
                    aria-labelledby="setting-assistantLastScreenCacheClear"
                    onClick={() => {
                      playUiSound("tick");
                      void service.clearAssistantLastScreenCache().then((ok) => {
                        if (ok) {
                          toast.success(t("settings.assistantLastScreenCache.clearedToast"));
                        } else {
                          toast.error(t("settings.assistantLastScreenCache.clearFailedToast"));
                        }
                      });
                    }}
                  >
                    {t("settings.assistantLastScreenCache.clearAction")}
                  </Button>
                </div>
                {desktopCacheClear() ? (
                  <div className="dokod-settings-row">
                    <div className="min-w-0">
                      <p id="setting-desktopCacheClear" className="type-small-strong">
                        {t("settings.desktopCache.clearLabel")}
                      </p>
                      <p id="setting-desktopCacheClear-description" className="mt-1 type-meta text-[var(--text-tertiary)]">
                        {t("settings.desktopCache.clearDescription")}
                      </p>
                    </div>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="shrink-0"
                      aria-labelledby="setting-desktopCacheClear"
                      aria-describedby="setting-desktopCacheClear-description"
                      onClick={() => {
                        playUiSound("tick");
                        void service.clearDesktopCache().then((ok) => {
                          if (ok) {
                            toast.success(t("settings.desktopCache.clearedToast"));
                          } else {
                            toast.error(t("settings.desktopCache.clearFailedToast"));
                          }
                        });
                      }}
                    >
                      {t("settings.desktopCache.clearAction")}
                    </Button>
                  </div>
                ) : null}
                <div className="dokod-settings-row">
                  <div className="min-w-0">
                    <p id="setting-githubStarPreview" className="type-small-strong">
                      {t("settings.githubStarPreview.label")}
                    </p>
                    <p id="setting-githubStarPreview-description" className="mt-1 type-meta text-[var(--text-tertiary)]">
                      {t("settings.githubStarPreview.description")}
                    </p>
                  </div>
                  <Switch
                    aria-labelledby="setting-githubStarPreview"
                    aria-describedby="setting-githubStarPreview-description"
                    checked={githubStarPreview}
                    onCheckedChange={(checked) => {
                      playUiSound("tick");
                      setGitHubStarPreviewVisible(checked);
                    }}
                  />
                </div>
                {import.meta.env.DEV ? (
                  <div className="dokod-settings-row">
                    <div className="min-w-0">
                      <p className="type-small-strong">UI Design System Showcase</p>
                      <p className="mt-1 type-meta text-[var(--text-tertiary)]">
                        /ui-showcase
                      </p>
                    </div>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        window.open("/ui-showcase", "_blank", "noopener,noreferrer");
                      }}
                    >
                      {t("common.actions.open")}
                    </Button>
                  </div>
                ) : null}
              </div>
              {developerSettings}
            </div>
          ) : null}
          </div>
        </div>

        {state.error ? (
          <div className="dokod-settings-pane-footer">
            <WorkbenchError
              layout="compact"
              message={t(state.error)}
              onRetry={state.ready ? undefined : () => service.load()}
            />
          </div>
        ) : null}
      </div>
    </DialogContent>
  </Dialog>;
}
