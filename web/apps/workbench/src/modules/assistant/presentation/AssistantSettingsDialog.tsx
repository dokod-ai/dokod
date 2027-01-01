import "./assistantSettingsSurface.css";
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { useSnapshot } from "valtio";
import { useService } from "@dokod/infra/di";
import { useDocumentDarkTheme } from "../../../shared/useDocumentDarkTheme";
import { useSettingsNavigation } from "../../../shared/useSettingsNavigation";
import { Button } from "@dokod/ui-system/components/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@dokod/ui-system/components/dialog";
import { Separator } from "@dokod/ui-system/components/separator";
import { ChevronRightIcon } from "@dokod/ui-system/icons/linear-icons";
import { NavAgentsIcon, SendToChatLinedIcon, SettingsIcon, SlidersLinedIcon, ThinkingIcon } from "@dokod/ui-system/icons/system-icons";
import { playUiSound } from "@dokod/ui-system/sound";
import { isImeKeyboardEvent } from "@dokod/ui-system/utils";
import {
  IAssistantDocuments,
  IAssistantRouterProfile,
  IAssistantService,
  IAssistantSettings,
  type AssistantSettingsSection,
} from "../contract";
import {
  ASSISTANT_DISPLAY_NAME,
  assistantIdentityProfileStore,
  resolveAssistantAvatar,
  resolveAssistantLocalizedNameSuffix,
} from "../domain/assistantIdentity";
import { personaGreeting } from "../domain/personaGreetings";
import { personaCat } from "../domain/personaCats";
import { AssistantAvatar } from "./AssistantAvatar";
import { useCurrentPersonaCat } from "./useCurrentPersonaCat";
import { MemorySettingsSection } from "./MemorySettingsSection";
import { PersonaSettingsDisclosure } from "./PersonaSettingsSection";
import { ProactiveSuggestionsSettingsSection } from "./ProactiveSuggestionsSettingsSection";
import { TaskPreferenceSettings } from "./TaskPreferenceSettings";
import { ComputerPreferenceSettings } from "./ComputerPreferenceSettings";
import { PanelLoadingSkeleton } from "../../../shared/LoadingSkeleton";
import { useDokodI18n } from "../../../i18n";
import { AgentModelCard } from "./AgentModelCard";

export interface AssistantSettingsDialogProps {
  readonly open: boolean;
  readonly section: AssistantSettingsSection;
  readonly initialMemoryPath?: string;
  onConsumedInitialMemoryPath?(): void;
  onSectionChange(section: AssistantSettingsSection): void;
  onOpenChange(open: boolean): void;
  onOpenGeneralSettings?(): void;
}

interface AssistantSettingsNavItem {
  readonly id: AssistantSettingsSection;
  readonly label: string;
  readonly title: string;
  readonly description: string;
  readonly icon: ReactNode;
  readonly badge?: string;
}

function AssistantSettingsNavList({
  open,
  locale,
  ariaLabel,
  navItems,
  activeId,
  tabRefs,
  onSelect,
  onKeyDown,
}: {
  readonly open: boolean;
  readonly locale: string;
  readonly ariaLabel: string;
  readonly navItems: readonly AssistantSettingsNavItem[];
  readonly activeId: AssistantSettingsSection;
  readonly tabRefs: React.MutableRefObject<Partial<Record<AssistantSettingsSection, HTMLButtonElement | null>>>;
  onSelect(section: AssistantSettingsSection): void;
  onKeyDown(event: KeyboardEvent<HTMLButtonElement>, index: number): void;
}) {
  const navIndicator = useSettingsNavigation(
    activeId,
    `${open ? "1" : "0"}|${locale}|${navItems.map(item => `${item.id}:${item.badge ?? ""}`).join(",")}`,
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
      {navItems.map((item, index) => {
        const active = item.id === activeId;
        return (
          <button
            key={item.id}
            ref={node => { tabRefs.current[item.id] = node; }}
            type="button"
            role="tab"
            id={`assistant-settings-tab-${item.id}`}
            data-testid={`assistant-settings-tab-${item.id}`}
            aria-selected={active}
            aria-controls={`assistant-settings-panel-${item.id}`}
            tabIndex={active ? 0 : -1}
            data-active={active ? "true" : "false"}
            data-indicator-key={item.id}
            className="dokod-settings-nav-item"
            onClick={() => onSelect(item.id)}
            onKeyDown={event => onKeyDown(event, index)}
          >
            <span className="dokod-settings-nav-item-icon">{item.icon}</span>
            <span className="min-w-0 flex-1 truncate">{item.label}</span>
            {item.badge ? (
              <span className="dokod-assistant-settings-nav-badge">{item.badge}</span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}

export function AssistantSettingsDialog({
  open,
  section,
  initialMemoryPath,
  onConsumedInitialMemoryPath,
  onSectionChange,
  onOpenChange,
  onOpenGeneralSettings,
}: AssistantSettingsDialogProps) {
  const { locale, t } = useDokodI18n();
  const service = useService(IAssistantService);
  const state = useSnapshot(service.store);
  void state.routerThreadRevision;
  const savedProfile = useSnapshot(assistantIdentityProfileStore);
  const documents = useService(IAssistantDocuments);
  const { memoryFilesLoaded } = useSnapshot(documents.store);
  const assistantSettings = useService(IAssistantSettings);
  const routerProfile = useService(IAssistantRouterProfile);
  const tabRefs = useRef<Partial<Record<AssistantSettingsSection, HTMLButtonElement | null>>>({});
  const paneBodyRef = useRef<HTMLDivElement>(null);
  const [returnMemoryPath, setReturnMemoryPath] = useState<string>();

  const hasActiveRouters = Boolean(state.agent?.routers.length || state.selectedRouterConversationId);
  const prevHasActiveRoutersRef = useRef(hasActiveRouters);

  useEffect(() => {
    if (!open) return;
    assistantSettings.loadOnOpen(service);
    // Defer background revalidation of already-cached settings until after the
    // dialog entrance animation settles so responses don't churn Valtio mid-frame.
    const timer = window.setTimeout(() => {
      assistantSettings.revalidateIfStale(service);
    }, 200);
    return () => window.clearTimeout(timer);
  }, [open, service, assistantSettings]);

  useEffect(() => {
    const hadActiveRouters = prevHasActiveRoutersRef.current;
    prevHasActiveRoutersRef.current = hasActiveRouters;
    if (open && !hadActiveRouters && hasActiveRouters) {
      void routerProfile.refresh();
    }
  }, [open, hasActiveRouters, routerProfile]);

  const darkTheme = useDocumentDarkTheme();
  const previewAvatar = resolveAssistantAvatar(savedProfile, { darkTheme });

  const navItems: readonly AssistantSettingsNavItem[] = [
    {
      id: "general",
      label: t("assistant.settings.tabs.general"),
      title: t("assistant.settings.tabs.general"),
      description: t("assistant.settings.pageSubtitle"),
      icon: <NavAgentsIcon aria-hidden size={15} />,
    },
    {
      id: "preferences",
      label: t("assistant.settings.tabs.preferences"),
      title: t("assistant.settings.tabs.preferences"),
      description: t("assistant.settings.settingsDialog.descriptions.routing"),
      icon: <SlidersLinedIcon aria-hidden size={15} />,
    },
    {
      id: "memory",
      label: t("assistant.settings.tabs.memory"),
      title: t("assistant.settings.tabs.memory"),
      description: t("assistant.settings.settingsDialog.descriptions.memory"),
      icon: <ThinkingIcon aria-hidden size={15} />,
    },
    {
      id: "proactive",
      label: t("assistant.settings.tabs.proactive"),
      title: t("assistant.settings.tabs.proactive"),
      description: t("assistant.settings.settingsDialog.descriptions.proactive"),
      icon: <SendToChatLinedIcon aria-hidden size={15} />,
    },
  ];

  // `persona` has no tab: persona links open Basic settings with the persona list expanded.
  const activeNav = navItems.find(item => item.id === section) ?? navItems[0]!;
  const needsAgent =
    !state.agent &&
    activeNav.id !== "proactive" &&
    !(activeNav.id === "memory" && memoryFilesLoaded);
  const agentPending = state.phase === "loading" ? (
    <PanelLoadingSkeleton label={t("assistant.settings.loading")} className="w-full max-w-xl" rows={4} />
  ) : (
    <div className="flex flex-col items-start gap-3">
      <p role="alert" className="m-0 type-small text-[var(--state-danger)]">
        {state.error || t("assistant.settings.loadFailed")}
      </p>
      <Button variant="outline" size="sm" onClick={() => void service.refreshBindings()}>
        {t("assistant.settings.retry")}
      </Button>
    </div>
  );

  useLayoutEffect(() => {
    if (paneBodyRef.current) {
      paneBodyRef.current.scrollTop = 0;
    }
  }, [activeNav.id, open]);

  const [pointedPersonaId, setPointedPersonaId] = useState("");
  const greeting = personaGreeting(pointedPersonaId, locale);

  const requestSection = (next: AssistantSettingsSection) => {
    if (next === activeNav.id) return;
    playUiSound("tick");
    onSectionChange(next);
  };

  const handleOpenChange = (
    nextOpen: boolean,
    options?: { readonly silentClose?: boolean },
  ) => {
    if (!nextOpen && !options?.silentClose) {
      playUiSound("off");
    }
    onOpenChange(nextOpen);
  };

  const handleTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    if (event.defaultPrevented || isImeKeyboardEvent(event)) return;
    let targetIndex: number | null = null;
    if (event.key === "ArrowDown" || event.key === "ArrowRight") {
      targetIndex = (index + 1) % navItems.length;
    } else if (event.key === "ArrowUp" || event.key === "ArrowLeft") {
      targetIndex = (index - 1 + navItems.length) % navItems.length;
    } else if (event.key === "Home") {
      targetIndex = 0;
    } else if (event.key === "End") {
      targetIndex = navItems.length - 1;
    }
    if (targetIndex === null) return;
    event.preventDefault();
    const target = navItems[targetIndex];
    if (!target) return;
    requestSection(target.id);
    tabRefs.current[target.id]?.focus();
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent
        closeLabel={t("settings.closeLabel")}
        closeSound={false}
        className="dokod-page-surface dokod-surface-assistant dokod-dialog dokod-settings-dialog dokod-assistant-settings-dialog flex gap-0 p-0"
        data-testid="assistant-settings-dialog"
        onOpenAutoFocus={event => {
          event.preventDefault();
          (event.currentTarget as HTMLElement | null)?.focus({ preventScroll: true });
        }}
      >
        <aside className="dokod-settings-nav">
          <div className="dokod-assistant-settings-nav-header">
            <span
              className="dokod-assistant-settings-nav-avatar"
              data-speaking={greeting ? "true" : undefined}
              aria-hidden="true"
            >
              <AssistantAvatar
                size={34}
                cat={greeting ? personaCat(pointedPersonaId) : undefined}
                colorId={previewAvatar.colorId}
                animated
                animateOnHover
              />
            </span>
            {greeting ? (
              <span key={pointedPersonaId} className="dokod-assistant-settings-greeting" aria-hidden="true">
                {greeting}
              </span>
            ) : null}
          </div>

          <AssistantSettingsNavList
            open={open}
            locale={locale}
            ariaLabel={t("assistant.settings.tabsAria")}
            navItems={navItems}
            activeId={activeNav.id}
            tabRefs={tabRefs}
            onSelect={requestSection}
            onKeyDown={handleTabKeyDown}
          />
          {onOpenGeneralSettings ? (
            <div className="dokod-settings-nav-footer">
              <div role="separator" aria-hidden className="dokod-settings-nav-divider" />
              <button
                type="button"
                className="dokod-settings-nav-item w-full"
                onClick={() => {
                  playUiSound("tick");
                  handleOpenChange(false, { silentClose: true });
                  onOpenGeneralSettings();
                }}
              >
                <span className="dokod-settings-nav-item-icon">
                  <SettingsIcon aria-hidden size={15} />
                </span>
                <span className="min-w-0 flex-1 truncate">{t("assistant.ux.openPreferencesLink")}</span>
                <ChevronRightIcon aria-hidden size={13} className="shrink-0 opacity-60" />
              </button>
            </div>
          ) : null}
        </aside>

        <div className="dokod-settings-main">
          <DialogHeader className="dokod-settings-pane-header">
            <div className="min-w-0">
              <DialogTitle>{activeNav.title}</DialogTitle>
              <DialogDescription className="mt-1">{activeNav.description}</DialogDescription>
            </div>
          </DialogHeader>

          <div
            ref={paneBodyRef}
            role="tabpanel"
            id={`assistant-settings-panel-${activeNav.id}`}
            aria-labelledby={`assistant-settings-tab-${activeNav.id}`}
            data-section={activeNav.id}
            className="dokod-settings-pane-body dokod-assistant-settings-pane-body"
          >
            {/* Personas don't depend on the Agent, so Basic settings shows them while it loads or fails. */}
            {needsAgent && activeNav.id !== "general" ? (
              <div className={activeNav.id === "memory" ? "p-6" : "py-6"}>{agentPending}</div>
            ) : (
              <div
                key={activeNav.id}
                className={activeNav.id === "memory" ? "flex min-h-0 flex-1 flex-col" : "flex flex-col gap-6"}
              >
                {activeNav.id === "preferences" ? (
                  <PreferencesSection />
                ) : activeNav.id === "memory" ? (
                  <MemorySettingsSection
                    initialPath={initialMemoryPath ?? returnMemoryPath}
                    onConsumedInitialPath={() => {
                      setReturnMemoryPath(undefined);
                      onConsumedInitialMemoryPath?.();
                    }}
                    onConfigureAssistant={path => {
                      setReturnMemoryPath(path);
                      requestSection("general");
                    }}
                  />
                ) : activeNav.id === "proactive" ? (
                  <ProactiveSuggestionsSettingsSection />
                ) : (
                  <IdentitySection
                    personaRequested={section === "persona"}
                    onPointPreset={setPointedPersonaId}
                    agentPending={needsAgent ? agentPending : null}
                  />
                )}
              </div>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function AssistantProfile({ requested, onPointPreset }: {
  readonly requested: boolean;
  readonly onPointPreset: (personaId: string) => void;
}) {
  const cat = useCurrentPersonaCat();
  const { t } = useDokodI18n();
  const savedProfile = useSnapshot(assistantIdentityProfileStore);
  const darkTheme = useDocumentDarkTheme();
  const previewAvatar = resolveAssistantAvatar(savedProfile, { darkTheme });
  const localizedNameSuffix = resolveAssistantLocalizedNameSuffix(
    ASSISTANT_DISPLAY_NAME,
    t("assistant.settings.profile.localizedNameSuffix"),
  );

  return (
    <PersonaSettingsDisclosure
      requested={requested}
      onPointPreset={onPointPreset}
      portrait={
        <AssistantAvatar
          size={62}
          cat={cat}
          viewBoxMode="tight"
          colorId={previewAvatar.colorId}
          animated
          followPointer
          interactive
          idleMischief
          ariaLabel={ASSISTANT_DISPLAY_NAME}
        />
      }
      identity={
        <span className="dokod-persona-name">
          {ASSISTANT_DISPLAY_NAME}
          {localizedNameSuffix ? (
            <span className="type-small font-normal text-[var(--text-secondary)]" data-testid="assistant-identity-name-suffix">
              {localizedNameSuffix}
            </span>
          ) : null}
        </span>
      }
    />
  );
}

function IdentitySection({ personaRequested, onPointPreset, agentPending }: {
  readonly personaRequested: boolean;
  readonly onPointPreset: (personaId: string) => void;
  /** Stands in for the Agent settings until the Agent is available. */
  readonly agentPending: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-7">
      <AssistantProfile requested={personaRequested} onPointPreset={onPointPreset} />
      <Separator />
      {agentPending ?? <AgentModelCard />}
    </div>
  );
}

function PreferencesSection() {
  const { t } = useDokodI18n();
  return (
    <div className="flex flex-col gap-7">
      <TaskPreferenceSettings
        framed={false}
        title={t("assistant.settings.sections.agentPreferences")}
      />
      <Separator />
      <ComputerPreferenceSettings
        framed={false}
        title={t("assistant.settings.sections.computerPreferences")}
      />
    </div>
  );
}
