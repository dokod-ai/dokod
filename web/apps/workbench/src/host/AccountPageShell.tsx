import type { ReactNode } from "react";
import { useNavigate } from "react-router";
import { useSnapshot } from "valtio";
import type { DokodApplication } from "../app/runtime";
import { RailSettingsButton, SignedOutRailSettingsButton } from "./RailSettingsButton";
import { AccountMenu } from "./AccountMenu";
import { WorkbenchNavigation, type NavigationIconProps } from "../modules/agent/presentation/WorkbenchNavigation";
import { IAssistantPersonas } from "../modules/assistant/contract";
import { CompactPersonaAvatar } from "../modules/assistant/presentation/CompactPersonaAvatar";
import { WorkbenchLayout } from "../modules/workbench-shell/presentation";
import { workbenchPath } from "./workbench-location";
import type { WorkbenchSurface } from "../modules/agent/contract";
import {
  ISettings,
  mergeVisibleSidebarOrder,
  type SettingsService,
} from "../modules/settings/contract";

function AccountShellAssistantIcon({ className, size = 20 }: NavigationIconProps) {
  const numericSize = typeof size === "number" ? size : Number.parseFloat(String(size)) || 20;
  return <CompactPersonaAvatar size={numericSize} className={className} />;
}

function AccountShellNavigation({
  settings,
  surface,
  onNavigate,
  accountMenu,
  settingsTrigger,
  hasPersonas,
}: {
  settings: SettingsService;
  surface: WorkbenchSurface;
  onNavigate(surface: WorkbenchSurface): void;
  accountMenu: ReactNode;
  settingsTrigger: ReactNode;
  hasPersonas: boolean;
}) {
  const state = useSnapshot(settings.store);
  return (
    <WorkbenchNavigation
      surface={surface}
      surfaces={state.preferences.navigation.sidebar}
      onReorderSurfaces={(nextSidebar) => {
        const preserved = mergeVisibleSidebarOrder(
          settings.store.preferences.navigation.sidebar,
          nextSidebar,
        );
        settings.update("navigation", {
          sidebar: preserved,
          accountMenu: [...settings.store.preferences.navigation.accountMenu],
        });
      }}
      onNavigate={onNavigate}
      accountMenu={accountMenu}
      settingsTrigger={settingsTrigger}
      homeIcon={hasPersonas ? AccountShellAssistantIcon : undefined}
    />
  );
}

/** Identity and non-Agent routes share the frame without leasing Agent resources. */
export function AccountPageShell({
  application,
  children,
  surface,
  header = null,
  onNavigateSurface,
  onOpenSignIn,
}: {
  application: DokodApplication;
  children: ReactNode;
  surface?: WorkbenchSurface;
  header?: ReactNode;
  onNavigateSurface?(surface: WorkbenchSurface): void;
  onOpenSignIn?(): void;
}) {
  const navigate = useNavigate();
  const settings = application.accountScope?.container.invokeFunction(accessor => accessor.get(ISettings));
  const hasPersonas = Boolean(
    application.accountScope?.container.invokeFunction((accessor) => {
      try {
        return accessor.get(IAssistantPersonas);
      } catch {
        return null;
      }
    }),
  );
  const handleNavigate = (target: WorkbenchSurface) => {
    if (onNavigateSurface) {
      onNavigateSurface(target);
      return;
    }
    void navigate(workbenchPath({ surface: target }));
  };
  const accountMenu = (
    <AccountMenu
      application={application}
      surface={surface}
      onNavigateSurface={handleNavigate}
      onOpenSignIn={onOpenSignIn}
    />
  );
  return (
    <WorkbenchLayout
      isHomeSurface={surface === "home"}
      header={header}
      navigation={
        settings && application.accountScope ? (
          <AccountShellNavigation
            settings={settings}
            settingsTrigger={<RailSettingsButton accountScope={application.accountScope} />}
            surface={surface ?? "home"}
            onNavigate={handleNavigate}
            accountMenu={accountMenu}
            hasPersonas={hasPersonas}
          />
        ) : (
          <WorkbenchNavigation
            surface={surface ?? "home"}
            onNavigate={handleNavigate}
            accountMenu={accountMenu}
            settingsTrigger={<SignedOutRailSettingsButton />}
          />
        )
      }
    >
      <div className={`dokod-workbench-surface${surface === "home" ? " is-home" : ""}`}>
        <div className="dokod-workbench-base">
          <main
            className={`dokod-workbench-main ${surface ? "relative" : "dokod-auth-surface"}`}
          >
            {children}
          </main>
        </div>
      </div>
    </WorkbenchLayout>
  );
}
