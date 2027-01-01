import { Suspense, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { useService } from "@dokod/infra/di";
import { ConfirmationDialog } from "@dokod/ui-system/components/confirmation-dialog";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@dokod/ui-system/components/dialog";
import { playUiSound } from "@dokod/ui-system/sound";
import { ensureI18nNamespaces, useDokodI18n } from "../../../i18n";
import { PanelLoadingSkeleton } from "../../../shared/LoadingSkeleton";
import { preloadableLazy } from "../../../shared/preloadableLazy";
import { SurfaceErrorBoundary } from "../../../shared/SurfaceErrorBoundary";
import { IAssistantInboxSettings } from "../contract";

export type InboxSettingsSection = "denoise" | "sources";

const inboxSettingsContent = preloadableLazy(
  async () => {
    const [mod] = await Promise.all([
      import("./InboxDenoiseSettings"),
      ensureI18nNamespaces(["assistantSettings"]),
    ]);
    return mod;
  },
);
const LazyInboxSettingsContent = inboxSettingsContent.Component;

export function preloadInboxSettingsContent() {
  return inboxSettingsContent.preload().catch(() => undefined);
}

export function InboxSettingsDialog({
  section,
  layer,
  onClose,
  onCloseAutoFocus,
  onOpenConnectors,
  onOpenAssistantSettings,
}: {
  section: InboxSettingsSection | null;
  layer?: "nested";
  onClose(): void;
  onCloseAutoFocus?(event: Event): void;
  onOpenConnectors(): void;
  onOpenAssistantSettings?(): void;
}) {
  const { t } = useDokodI18n();
  const inboxSettings = useService(IAssistantInboxSettings);
  const dialogRef = useRef<HTMLDivElement>(null);
  const editingFocusRef = useRef<HTMLElement | null>(null);
  const [pendingAction, setPendingAction] = useState<"close" | "connectors" | "assistant" | null>(null);

  const commitLeave = (action: "close" | "connectors" | "assistant") => {
    onClose();
    if (action === "connectors") onOpenConnectors();
    if (action === "assistant") onOpenAssistantSettings?.();
  };

  const requestLeave = (action: "close" | "connectors" | "assistant") => {
    if (inboxSettings.hasUnsavedRules) {
      const focused = document.activeElement;
      editingFocusRef.current = focused instanceof HTMLElement && dialogRef.current?.contains(focused)
        ? focused
        : dialogRef.current;
      setPendingAction(action);
      playUiSound("alert");
      return;
    }
    commitLeave(action);
  };

  return (
    <Dialog open={section !== null} onOpenChange={open => { if (!open) requestLeave("close"); }}>
      <DialogContent
        ref={dialogRef}
        layer={layer}
        className="dokod-page-surface dokod-surface-assistant dokod-dialog flex max-h-[min(86dvh,720px)] flex-col gap-0 overflow-hidden p-0 sm:max-w-[580px]"
        closeLabel={t("settings.closeLabel")}
        onOpenAutoFocus={event => {
          event.preventDefault();
          dialogRef.current?.focus({ preventScroll: true });
        }}
        onCloseAutoFocus={onCloseAutoFocus}
      >
        <DialogHeader className="shrink-0 border-b border-[var(--border-1)] px-6 py-4 pr-14">
          <DialogTitle>{t("assistant.settings.tabs.inbox")}</DialogTitle>
          <DialogDescription>{t("assistant.settings.settingsDialog.descriptions.inbox")}</DialogDescription>
        </DialogHeader>

        <div className="dokod-settings-pane-body">
          <SurfaceErrorBoundary onRetry={() => {
            dialogRef.current?.focus({ preventScroll: true });
            preloadInboxSettingsContent();
          }}>
            <Suspense fallback={<PanelLoadingSkeleton delayMs={0} />}>
              <LazyInboxSettingsContent
                section={section}
                onManageConnectors={() => requestLeave("connectors")}
                onConfigureAssistant={onOpenAssistantSettings ? () => requestLeave("assistant") : undefined}
              />
            </Suspense>
          </SurfaceErrorBoundary>
        </div>

        <ConfirmationDialog
          layer="nested"
          overlayClassName={layer === "nested" ? "z-[var(--z-dialog-nested)]!" : undefined}
          tone="destructive"
          open={pendingAction !== null}
          onOpenChange={open => {
            if (open) return;
            setPendingAction(null);
            requestAnimationFrame(() => {
              if (document.activeElement === document.body) {
                editingFocusRef.current?.focus({ preventScroll: true });
              }
            });
          }}
          title={t("assistant.documents.closeConfirmTitle")}
          description={t("assistant.documents.closeConfirmDescription")}
          cancelLabel={t("assistant.documents.continueEditing")}
          confirmLabel={t("assistant.documents.discardChanges")}
          onConfirm={() => {
            if (!pendingAction) return;
            flushSync(() => setPendingAction(null));
            commitLeave(pendingAction);
          }}
        />
      </DialogContent>
    </Dialog>
  );
}
