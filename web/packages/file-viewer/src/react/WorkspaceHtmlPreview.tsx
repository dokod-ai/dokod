import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { ErrorState } from "@dokod/ui-system/components/error-state";
import {
  useCoveredFrameFocus,
  useHtmlPreviewTransport,
  type HtmlPreviewHostRequest,
  type HtmlPreviewSelection,
  type HtmlPreviewTransportEvent,
} from "./htmlPreviewTransport.ts";

/** How long a page may stay covered. A slower one is shown as it is, and reported as `slow`. */
const COVER_LIMIT_MS = 12_000;

/** The sandbox bootstrap owns Blob CSP; the main application's CSP stays strict. */
export function WorkspaceHtmlPreview({
  source,
  followTheme,
  title,
  endpoint,
  previewId,
  reloadVersion = 0,
  unavailableLabel = "This deployment has no HTML preview endpoint",
  loadingFallback,
  onEvent,
  onHostRequest,
  onSelection,
  onFrame,
}: {
  source: string;
  followTheme: boolean;
  title: string;
  endpoint?: string;
  previewId?: string;
  reloadVersion?: number;
  /** Says that this page cannot be previewed, where the host has no preview endpoint. */
  unavailableLabel?: string;
  /** Covers the frame until the page is ready. */
  loadingFallback?: ReactNode;
  onEvent?(event: HtmlPreviewTransportEvent): void;
  onHostRequest?(request: HtmlPreviewHostRequest): void;
  onSelection?(selection: HtmlPreviewSelection | null): void;
  onFrame?(frame: HTMLIFrameElement | null): void;
}) {
  const frame = useRef<HTMLIFrameElement>(null),
    form = useRef<HTMLFormElement>(null);
  const name = useId();
  const frameCallback = useRef(onFrame);
  frameCallback.current = onFrame;
  useEffect(() => {
    frameCallback.current?.(frame.current);
    return () => {
      frameCallback.current?.(null);
    };
  }, [endpoint]);
  // One identity per load, so a reload is covered in the same render that starts it.
  const load = useMemo(
    () => ({}),
    [endpoint, followTheme, previewId, reloadVersion, source],
  );
  const [settledLoad, setSettledLoad] = useState<object | null>(null);
  const covered = Boolean(loadingFallback && endpoint && previewId) && settledLoad !== load;
  useCoveredFrameFocus(frame, covered);
  const event = useRef(onEvent);
  event.current = onEvent;
  useEffect(() => {
    if (!covered) return;
    const timer = setTimeout(() => {
      setSettledLoad(load);
      event.current?.({ kind: "slow", details: {} });
    }, COVER_LIMIT_MS);
    return () => clearTimeout(timer);
  }, [covered, load]);
  useHtmlPreviewTransport({
    frame,
    form,
    source,
    followTheme,
    endpoint,
    previewId,
    reloadVersion,
    onEvent: (next) => {
      if (next.kind === "ready") setSettledLoad(load);
      onEvent?.(next);
    },
    onHostRequest,
    onSelection,
  });
  if (!endpoint) return <ErrorState layout="block" className="size-full" title={unavailableLabel} />;
  return (
    <div className="relative size-full min-h-0">
      <form
        ref={form}
        action={endpoint}
        method="post"
        encType="multipart/form-data"
        target={name}
        hidden
      >
        <textarea name="html" value={source} readOnly />
      </form>
      <iframe
        ref={frame}
        name={name}
        title={title}
        inert={covered}
        sandbox="allow-scripts"
        referrerPolicy="no-referrer"
        className="block size-full border-0 bg-[var(--background-fronted)]"
      />
      {covered ? (
        <div className="absolute inset-0 bg-[var(--background-fronted)]">{loadingFallback}</div>
      ) : null}
    </div>
  );
}
