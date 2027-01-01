import { createContext, useContext, useMemo, type ReactNode } from "react";

export const ASSISTANT_SETTINGS_PATH = "/?assistantSettings=general";

export interface OpenPrimaryRouterOptions {
  readonly openModelPicker?: boolean;
  readonly requestedModelPickerTab?: string | null;
  /** Opens as a switch to this Agent, preselected; nothing changes until the user saves. */
  readonly switchTo?: PrimaryRouterTarget;
  /** Hears the computer and Agent once the user saved them in this opening. */
  onSaved?(saved: PrimaryRouterTarget): void;
}

export interface PrimaryRouterTarget {
  readonly computerId: string;
  readonly agentKey: string;
}

export interface SwitchActiveModelToOfficialResult {
  readonly ok: boolean;
  readonly model?: string;
  readonly error?: string;
}

interface RoutingPreferenceDialogContextValue {
  openPreferences?(): void;
  preloadPreferences?(): void;
  openPrimaryRouter?(options?: OpenPrimaryRouterOptions): void;
  preloadPrimaryRouter?(): void;
  switchActiveModelToOfficial?(target: {
    readonly computerId: string;
    readonly agentKey: string;
  }): Promise<SwitchActiveModelToOfficialResult>;
}

const RoutingPreferenceDialogContext =
  createContext<RoutingPreferenceDialogContextValue | null>(null);

export function AssistantRoutingPreferenceDialogProvider({
  onOpenPreferences,
  onPreloadPreferences,
  onOpenPrimaryRouter,
  onPreloadPrimaryRouter,
  onSwitchActiveModelToOfficial,
  children,
}: {
  onOpenPreferences?(): void;
  onPreloadPreferences?(): void;
  onOpenPrimaryRouter?(options?: OpenPrimaryRouterOptions): void;
  onPreloadPrimaryRouter?(): void;
  onSwitchActiveModelToOfficial?(target: {
    readonly computerId: string;
    readonly agentKey: string;
  }): Promise<SwitchActiveModelToOfficialResult>;
  children: ReactNode;
}) {
  const value = useMemo<RoutingPreferenceDialogContextValue>(
    () => ({
      openPreferences: onOpenPreferences,
      preloadPreferences: onPreloadPreferences,
      openPrimaryRouter: onOpenPrimaryRouter,
      preloadPrimaryRouter: onPreloadPrimaryRouter,
      switchActiveModelToOfficial: onSwitchActiveModelToOfficial,
    }),
    [
      onOpenPreferences,
      onPreloadPreferences,
      onOpenPrimaryRouter,
      onPreloadPrimaryRouter,
      onSwitchActiveModelToOfficial,
    ],
  );
  return (
    <RoutingPreferenceDialogContext.Provider value={value}>
      {children}
    </RoutingPreferenceDialogContext.Provider>
  );
}

export function useAssistantDispatchPreferencesDialog() {
  return useContext(RoutingPreferenceDialogContext);
}
