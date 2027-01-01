import { ensureI18nNamespaces, t } from "../../../i18n";
import { RIGHT_PANEL_TIERS } from "../../../shared/companionLayoutGeometry";
import { PanelLoadingSkeleton } from "../../../shared/LoadingSkeleton";
import { preloadableLazy } from "../../../shared/preloadableLazy";
import { defineSidebarContentConfig, type ICompanionSidebar } from "../../companion-sidebar/contract";
import { SidebarPanelBoundary } from "../../companion-sidebar/presentation/SidebarPanelBoundary";
import { COMPUTER_SIDEBAR_KIND, type ComputerSidebarPayload } from "../contract";

const computerSidebarPanel = preloadableLazy(async () => {
  const [module] = await Promise.all([
    import("./ComputerSidebarPanel"),
    ensureI18nNamespaces(["workspaces"]),
  ]);
  return { default: module.ComputerSidebarPanel };
});
const LazyComputerSidebarPanel = computerSidebarPanel.Component;

function preloadComputerSidebarPanel(): void {
  void computerSidebarPanel.preload().catch(() => undefined);
}

/** A computer beside the assistant chat, with the width the Computers & Agents drawer uses. */
export function createComputerSidebarConfig(sidebar: Pick<ICompanionSidebar, "update">) {
  return defineSidebarContentConfig<typeof COMPUTER_SIDEBAR_KIND, ComputerSidebarPayload>({
    kind: COMPUTER_SIDEBAR_KIND,
    label: () => t("common.computer.defaultName"),
    widthTier: "code-preview",
    minWidth: RIGHT_PANEL_TIERS["code-preview"].minWidth,
    render: ({ scopeKey, content, compact, overlay, maximized, canGoBack, back, close }) => (
      <SidebarPanelBoundary
        key={content.key}
        headerClassName="min-h-[68px] border-b border-[var(--border-1)] px-5"
        label={t("common.computer.defaultName")}
        compact={compact}
        maximized={maximized}
        close={close}
        onRetry={preloadComputerSidebarPanel}
        fallback={<PanelLoadingSkeleton label={t("common.loading.default")} className="p-6" rows={4} />}
      >
        <LazyComputerSidebarPanel
          payload={content.payload}
          overlay={overlay}
          canGoBack={canGoBack}
          onTabChange={(tab) =>
            sidebar.update(scopeKey, { ...content, payload: { ...content.payload, tab } })
          }
          onBack={back}
          onClose={close}
        />
      </SidebarPanelBoundary>
    ),
  });
}
