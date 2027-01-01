import { Suspense, useCallback, useEffect, useState } from "react";
import { useService } from "@dokod/infra/di";
import { useSnapshot } from "valtio";
import { ensureI18nNamespaces } from "../../../i18n";
import { preloadableLazy } from "../../../shared/preloadableLazy";
import { OverlayErrorBoundary } from "../../../shared/SurfaceErrorBoundary";
import { IConnectorGuidance, type ConnectorReference, type FeishuIntegrations } from "../contract";

const connectorGuidanceDialog = preloadableLazy(async () => {
  const [{ ConnectorGuidanceDialog }] = await Promise.all([
    import("./ConnectorGuidanceDialog"),
    ensureI18nNamespaces(["computers"]),
  ]);
  return { default: ConnectorGuidanceDialog };
}, "connectorGuidance");
const LazyConnectorGuidanceDialog = connectorGuidanceDialog.Component;

/**
 * Keeps AccountConnectors (~132 KB JS + CSS) out of the initial bundle until a
 * connector guidance dialog is actually opened or idle-preloaded, then stays
 * mounted so close transitions complete smoothly.
 */
export function ConnectorGuidanceDialogGate({
  initial,
  onDismiss,
  feishuIntegrations,
}: {
  initial: ConnectorReference | null;
  onDismiss(): void;
  feishuIntegrations?: FeishuIntegrations;
}) {
  const service = useService(IConnectorGuidance);
  const { reference } = useSnapshot(service.store);
  const [hasOpened, setHasOpened] = useState(() => Boolean(initial || reference));
  if (reference && !hasOpened) {
    setHasOpened(true);
  }
  useEffect(() => {
    if (initial) service.open(initial);
    return () => {
      if (initial) service.close();
    };
  }, [service, initial]);
  const handleDismiss = useCallback(() => {
    service.close();
    onDismiss();
  }, [onDismiss, service]);
  if (!reference && !hasOpened) return null;
  const resetKey = reference
    ? `${reference.threadId}:${reference.key}:${reference.query}:${reference.requestId ?? ""}`
    : "";
  return (
    <OverlayErrorBoundary open={Boolean(reference)} resetKey={resetKey} onDismiss={handleDismiss}>
      <Suspense fallback={null}>
        <LazyConnectorGuidanceDialog
          initial={null}
          onDismiss={onDismiss}
          feishuIntegrations={feishuIntegrations}
        />
      </Suspense>
    </OverlayErrorBoundary>
  );
}
