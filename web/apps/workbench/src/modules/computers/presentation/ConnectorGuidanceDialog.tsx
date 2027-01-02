import { useService } from "@dokod/infra/di";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@dokod/ui-system/components/dialog";
import { useEffect, useState } from "react";
import { useSnapshot } from "valtio";
import { useDokodI18n } from "../../../i18n";
import { WorkbenchError } from "../../../shared/WorkbenchError";
import { IConnectorGuidance, type ConnectorReference, type FeishuIntegrations } from "../contract";
import { AccountConnectorsPanel, GitHubConnectionConnectorCard } from "./AccountConnectors";

export function ConnectorGuidanceDialog({ initial, onDismiss, feishuIntegrations }: {
  initial: ConnectorReference | null;
  onDismiss(): void;
  feishuIntegrations?: FeishuIntegrations;
}) {
  const { t } = useDokodI18n();
  const service = useService(IConnectorGuidance);
  const guidance = useSnapshot(service.store);
  const liveReference = guidance.reference;
  const [retainedReference, setRetainedReference] = useState<ConnectorReference | null>(liveReference);
  useEffect(() => {
    if (initial) service.open(initial);
    return () => { if (initial) service.close(); };
  }, [service, initial]);
  useEffect(() => {
    if (liveReference) {
      setRetainedReference(liveReference);
      return;
    }
    if (retainedReference) {
      const timer = window.setTimeout(() => setRetainedReference(null), 220);
      return () => window.clearTimeout(timer);
    }
  }, [liveReference, retainedReference]);
  const reference = liveReference ?? retainedReference;
  if (!reference) return null;
  const closeGuidance = () => {
    service.close();
    onDismiss();
  };

  return (
    <Dialog open={Boolean(liveReference)} onOpenChange={open => {
      if (!open) {
        closeGuidance();
      }
    }}>
      <DialogContent
        className="dokod-dialog dokod-connector-guidance-dialog"
        closeLabel={t("computers.connectors.guidance.closeLabel")}
      >
        <DialogHeader className="shrink-0">
          <DialogTitle>{t("computers.connectors.guidance.title")}</DialogTitle>
          {reference.requestId ? (
            <DialogDescription>{t("computers.connectors.guidance.description")}</DialogDescription>
          ) : null}
        </DialogHeader>
        {guidance.setupError ? (
          <WorkbenchError layout="compact" className="shrink-0" message={guidance.setupError} />
        ) : null}
        {guidance.selecting ? (
          <p role="status" className="m-0 shrink-0 type-small text-[var(--text-secondary)]">
            {t("computers.connectors.guidance.linkingTask")}
          </p>
        ) : null}
        {reference.key === "github-connection" ? (
          <ul
            aria-label={t("computers.connectors.panel.matchedConnectorsAria")}
            className="m-0 grid list-none grid-cols-1 gap-3 p-0"
          >
            <GitHubConnectionConnectorCard
              focused
              guidance={reference}
              modalLayer="nested"
              prepareSetup={(key) => service.prepareSetup(key)}
              onCompleted={closeGuidance}
            />
          </ul>
        ) : (
          <AccountConnectorsPanel
            guidance={reference}
            prepareSetup={(key) => service.prepareSetup(key)}
            onCompleted={closeGuidance}
            feishuIntegrations={feishuIntegrations}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}
