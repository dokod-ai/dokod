import { Button } from "@dokod/ui-system/components/button";
import { SettingsIcon } from "@dokod/ui-system/icons";
import type { AccountScope } from "../app/runtime";
import { useCallback, useEffect, useState } from "react";
import { useDokodI18n } from "../i18n";
import { IAccountProfile } from "../modules/account-profile/contract";
import { IAssistantTimeZone } from "../modules/assistant/contract";
import { ISettings } from "../modules/settings/contract";
import { createSignedOutSettings } from "../modules/settings/composition";
import { PersonaSettingsIcon } from "../modules/assistant/presentation/PersonaSettingsIcon";
import { SettingsDialog, preloadSettingsDialog } from "../modules/settings/presentation";
import { IBillingPreview } from "../modules/billing-preview/contract";
import { IPromptSuggestions } from "../modules/prompt-suggestions/contract";
import { IUnreadRecaps } from "../modules/unread-recap/contract";
import { IWorkRegion } from "../modules/work-region/contract";
import { onDesktopSettingsOpenRequested } from "../shared/desktopShell";
import { shouldSkipBackgroundPreload } from "../shared/fileContentPreloadCache";
import { useWorkbenchShell } from "../modules/workbench-shell/presentation";
import { QuickTooltip } from "../shared/QuickTooltip";

export function warmGeneralSettingsData(accountScope: AccountScope, force = true): void {
  preloadSettingsDialog();
  void import("../modules/assistant/presentation").then(mod => mod.preloadSettingsPanels()).catch(() => undefined);
  if (!force && shouldSkipBackgroundPreload()) return;
  accountScope.container.invokeFunction((accessor) => {
    void accessor.get(IAccountProfile).loadAccountName?.();
    const billingPreview = accessor.get(IBillingPreview);
    // Warming up reads the choice once; opening Settings reads it again.
    if (force || !billingPreview.store.loaded) void billingPreview.load();
    try {
      const promptSuggestions = accessor.get(IPromptSuggestions);
      if (force || !promptSuggestions.store.loaded) void promptSuggestions.load();
      const unreadRecaps = accessor.get(IUnreadRecaps);
      if (force || !unreadRecaps.store.loaded) void unreadRecaps.load();
    } catch {
      // Optional in isolated test containers.
    }
    const workRegion = accessor.get(IWorkRegion);
    if (workRegion.store.status === "idle") {
      void workRegion.load().catch(() => undefined);
    }
    const timeZone = accessor.get(IAssistantTimeZone);
    if (!timeZone.store.settings) {
      void timeZone.preload().catch(() => undefined);
    }
  });
}

export function RailSettingsButton({ accountScope }: { accountScope: AccountScope }) {
  return (
    <SettingsButton
      onPreload={() => warmGeneralSettingsData(accountScope, false)}
      onOpen={() => {
        warmGeneralSettingsData(accountScope);
        accountScope.container.invokeFunction(accessor => accessor.get(ISettings)).setOpen(true);
      }}
    />
  );
}

export function SignedOutRailSettingsButton() {
  const [settings, setSettings] = useState<ReturnType<typeof createSignedOutSettings>>();
  useEffect(() => () => settings?.dispose(), [settings]);
  const open = useCallback(() => {
    const service = settings ?? createSignedOutSettings();
    service.setOpen(true);
    setSettings(service);
  }, [settings]);
  // The gear and the application menu share this open. The page does not listen for the keys.
  useEffect(() => onDesktopSettingsOpenRequested(open), [open]);

  return (
    <>
      <SettingsButton onPreload={() => preloadSettingsDialog({ signedOut: true })} onOpen={open} />
      {settings && (
        <SettingsDialog
          service={settings}
          signedOut
          renderAssistantAvatar={size => <PersonaSettingsIcon personaId="preset:balanced" size={size} />}
        />
      )}
    </>
  );
}

function SettingsButton({ onOpen, onPreload }: { onOpen(): void; onPreload?(): void }) {
  const { t } = useDokodI18n();
  const { railCollapsed } = useWorkbenchShell();
  const label = t("common.account.settings");
  return (
    <QuickTooltip label={label} side={railCollapsed ? "right" : "top"} sideOffset={railCollapsed ? 10 : 8}>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="dokod-navigation-tool-btn"
        aria-label={label}
        aria-haspopup="dialog"
        onPointerEnter={onPreload}
        onFocus={onPreload}
        onClick={onOpen}
      >
        <SettingsIcon aria-hidden="true" size={18} />
      </Button>
    </QuickTooltip>
  );
}
