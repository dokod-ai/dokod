import { InstantiationContext } from "@dokod/infra/di";
import { DriveItemViewerDialog, DriveSaveAction } from "../modules/drive/presentation";
import { useEffect, useMemo, useRef, useState } from "react";
import { useSnapshot } from "valtio";
import { dokodRequestTimeoutMs } from "@dokod/sdk";
import { isWorkspaceHtmlFile } from "@dokod/file-viewer/core";
import { FileViewer, type FileViewerResourceAdapter } from "@dokod/file-viewer/react";
import { Button } from "@dokod/ui-system/components/button";
import { toast, Toaster } from "@dokod/ui-system/components/sonner";
import { DownloadIcon, RefreshIcon } from "@dokod/ui-system/icons/system-icons";
import type { DokodApplication } from "../app/runtime";
import { getWorkbenchFallbackTitle, useDokodI18n } from "../i18n";
import { errorMessage } from "../shared/errors";
import { downloadFileFromUrl } from "../shared/fileDownload";
import { defaultFileViewerCatalog } from "../shared/fileViewerCatalogRuntime";
import { handleHtmlHostRequest } from "../shared/htmlHostRequest";
import {
  HtmlPreviewError,
  prepareStandaloneHtmlPreview,
  resolveHtmlPreviewEndpoint,
  validateHtmlPreviewTarget,
} from "../shared/htmlPreview";
import type { HtmlPreviewPageTarget } from "../shared/htmlPreviewPage";
import { DelayedDocumentLoader } from "../shared/PortalDocumentLoader";
import { useSurfaceBootReady } from "../shared/useSurfaceBootReady";
import { formatDocumentTitle, useRouteDocumentTitle } from "./documentTitle";

interface LoadedPage {
  readonly endpoint: string;
  readonly mimeType: string;
  readonly name: string;
  readonly previewId: string;
  readonly url: string;
}

/** One saved HTML file on a page of its own, in the same isolated frame as the side panel. */
export default function HtmlPreviewRoute({
  application,
  target,
}: {
  application: DokodApplication;
  target: HtmlPreviewPageTarget | "invalid";
}) {
  const { t } = useDokodI18n();
  const state = useSnapshot(application.store);
  const account = state.phase === "ready" ? application.accountScope : null;
  const signedOut = state.phase === "signed-out";
  useSurfaceBootReady(state.phase !== "loading");
  if (target === "invalid") {
    return (
      <main className="dokod-workbench" data-boot-ready="true">
        <p role="alert" className="m-auto">{t("common.commandPalette.previewUnavailable")}</p>
      </main>
    );
  }
  return (
    <main className="dokod-workbench" data-boot-ready="true">
      {account ? (
        <InstantiationContext instantiationService={account.container}>
          <HtmlPreviewPage
            key={`${target.kind}:${target.id}`}
            dokod={account.dokod}
            kind={target.kind}
            id={target.id}
          />
          <DriveItemViewerDialog />
          <Toaster />
        </InstantiationContext>
      ) : state.phase !== "loading" ? (
        <div className="m-auto grid justify-items-center gap-4 p-6 text-center">
          <h1>{signedOut ? t("common.auth.signInTitle") : t("common.auth.unavailableTitle")}</h1>
          {signedOut ? <p className="dokod-muted">{t("common.auth.signInRedirectHint")}</p> : null}
          {state.error ? <p role="alert">{state.error}</p> : null}
          <Button
            disabled={state.signingIn}
            onClick={() => (signedOut ? application.startLogin() : void application.refresh())}
          >
            {signedOut ? t("common.actions.signIn") : t("common.actions.retry")}
          </Button>
        </div>
      ) : null}
    </main>
  );
}

function HtmlPreviewPage({
  dokod,
  kind,
  id,
}: {
  dokod: NonNullable<DokodApplication["accountScope"]>["dokod"];
  kind: HtmlPreviewPageTarget["kind"];
  id: string;
}) {
  const { locale, t } = useDokodI18n();
  const [attempt, setAttempt] = useState(0);
  const [page, setPage] = useState<LoadedPage | null>(null);
  const [error, setError] = useState("");
  const [stalled, setStalled] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const frameRef = useRef<HTMLIFrameElement | null>(null);

  useRouteDocumentTitle(
    formatDocumentTitle([page?.name ?? t("workspaces.preview.webPreview")], {
      fallback: getWorkbenchFallbackTitle(locale),
    }),
  );

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setPage(null);
    setError("");
    setStalled(false);
    const readFile = async () => {
      if (kind === "attachment") {
        const file = await dokod.thread.attachment(id, signal);
        return { name: file.name, mimeType: file.mimeType, size: file.sizeBytes, url: file.downloadUrl };
      }
      const file = await dokod.drive.preview(id, signal);
      return { name: file.name, mimeType: file.contentType, size: file.size, url: file.url };
    };
    void Promise.all([readFile(), resolveHtmlPreviewEndpoint(signal)])
      .then(([file, endpoint]) => {
        if (signal.aborted) return;
        if (!isWorkspaceHtmlFile(file.name, file.mimeType)) {
          setError(t("workspaces.preview.attachment.unsupportedNotice"));
          return;
        }
        validateHtmlPreviewTarget(endpoint, file.url, file.size);
        setPage({
          endpoint,
          mimeType: file.mimeType,
          name: file.name,
          previewId: crypto.randomUUID(),
          url: file.url,
        });
      })
      .catch((reason: unknown) => {
        if (signal.aborted) return;
        setError(errorMessage(reason, t("workspaces.preview.attachment.loadFailedNotice")));
      });
    return () => controller.abort();
  }, [attempt, dokod, id, kind, t]);

  const download = async () => {
    setDownloading(true);
    try {
      // The link the page loaded with may have expired by now.
      const signal = AbortSignal.timeout(dokodRequestTimeoutMs);
      if (kind === "attachment") {
        const file = await dokod.thread.attachment(id, signal, { download: true });
        await downloadFileFromUrl(file.downloadUrl, file.name);
      } else {
        const item = await dokod.drive.item(id, signal);
        if (item.kind !== "file") throw new Error("Not a file");
        const { url } = await dokod.drive.content(item, false, signal);
        await downloadFileFromUrl(url, item.name);
      }
    } catch (reason) {
      toast.error(errorMessage(reason, t("workspaces.preview.attachment.downloadFailedToast")));
    } finally {
      setDownloading(false);
    }
  };

  const resources = useMemo<FileViewerResourceAdapter | undefined>(
    () =>
      page
        ? {
            htmlEndpoint: page.endpoint,
            previewId: page.previewId,
            prepareHtml: (source, signal) =>
              prepareStandaloneHtmlPreview(source, page.previewId, signal, page.name, {
                hostBridge: true,
              }),
            onHtmlEvent: (event) => {
              // Only a page that never finished loading fails; script errors belong to the page.
              if (event.kind === "error" && event.details.timeout === true) setStalled(true);
            },
            onHtmlFrame: (frame) => {
              frameRef.current = frame;
            },
            onHtmlHostRequest: (request) =>
              handleHtmlHostRequest(request, {
                frame: frameRef.current,
                noticeId: "html-host-request",
                openLink: (url) => window.open(url, "_blank", "noopener,noreferrer"),
              }),
          }
        : undefined,
    [page],
  );

  const failure = error || (stalled ? t("workspaces.preview.attachment.loadFailedNotice") : "");
  const save = kind === "attachment" ? <DriveSaveAction variant="button" input={{ kind, id }} /> : null;
  if (failure) {
    return (
      <div className="m-auto grid justify-items-center gap-3 p-6 text-center">
        <p role="alert" className="m-0 max-w-sm type-small text-[var(--text-secondary)]">{failure}</p>
        <Button size="sm" variant="outline" onClick={() => setAttempt((n) => n + 1)}>
          <RefreshIcon size={14} aria-hidden />
          {t("workspaces.preview.attachment.reload")}
        </Button>
        {save}
      </div>
    );
  }
  const loader = <DelayedDocumentLoader kind="website" delayMs={150} fileName={page?.name} />;
  if (!page) return loader;
  return (
    <FileViewer
      key={page.previewId}
      catalog={defaultFileViewerCatalog}
      className="size-full"
      fileName={page.name}
      mimeType={page.mimeType}
      url={page.url}
      resources={resources}
      variant="embedded"
      toolbarActions={
        <>{save}
        <Button size="sm" variant="outline" disabled={downloading} onClick={() => void download()}>
          <DownloadIcon size={14} aria-hidden />
          {t("workspaces.preview.attachment.downloadFile")}
        </Button></>
      }
      htmlLabels={{
        preview: t("workspaces.preview.attachment.htmlModePreview"),
        code: t("workspaces.preview.attachment.htmlModeCode"),
        mode: t("workspaces.preview.attachment.htmlModeLabel"),
        loading: t("workspaces.preview.attachment.htmlLoading"),
        error: t("workspaces.preview.attachment.htmlError"),
      }}
      loadingFallback={loader}
      onStateChange={(next) => {
        if (!next.error) return;
        setError(
          next.error instanceof HtmlPreviewError
            ? next.error.message
            : t("workspaces.preview.attachment.loadFailedNotice"),
        );
      }}
    />
  );
}
