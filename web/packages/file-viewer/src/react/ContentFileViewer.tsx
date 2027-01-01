import { Component, useEffect, useRef, useState, type ReactNode } from "react";
import type { FileViewerProps } from "@file-viewer/react";
import { SegmentBar } from "./controls.tsx";
import type {
  FileViewerContent,
  FileViewerContentEngine
} from "../core/contentEngine.ts";
import { FileViewerSession } from "./fileViewerSession.ts";
import type { WorkspaceFileViewerOfficeLabels } from "./workspaceOfficePageNavigator.ts";

export function ContentFileViewer(input: {
  buffer?: ArrayBuffer;
  url?: string;
  fileName: string;
  mimeType?: string;
  load: () => Promise<FileViewerContentEngine>;
  variant?: "card" | "embedded" | "window";
  className?: string;
  htmlLabels?: { preview: string; code: string; mode: string };
  officeLabels?: WorkspaceFileViewerOfficeLabels;
  fallback?: ReactNode;
  loadingFallback?: ReactNode;
  onMetadataChange?: (
    metadata: import("../core/contentEngine.ts").FileViewerMetadata
  ) => void;
  onStateChange?: FileViewerProps["onStateChange"];
}) {
  const [state, setState] = useState<{
    source?: typeof input;
    document?: FileViewerContent;
    error?: unknown;
  }>({});
  const metadataNotify = useRef(input.onMetadataChange);
  metadataNotify.current = input.onMetadataChange;
  const notify = useRef(input.onStateChange);
  notify.current = input.onStateChange;
  const report = (loading: boolean, ready: boolean, error: unknown = null) =>
    notify.current?.({
      loading,
      ready,
      error,
      lastEvent: null,
      lifecycle: null,
      availability: null,
      search: null,
      zoom: null,
      location: null
    });
  useEffect(() => {
    const session = new FileViewerSession<FileViewerContent>();
    let active = true;
    setState({});
    report(true, false);
    void session.open(input).then(
      (document) => {
        if (active) {
          setState({ source: input, document });
        }
      },
      (error) => {
        if (active) {
          setState({ source: input, error });
          report(false, false, error);
        }
      }
    );
    return () => {
      active = false;
      session.dispose();
    };
  }, [input.buffer, input.url, input.fileName, input.mimeType, input.load]);
  if (
    !state.source ||
    state.source.buffer !== input.buffer ||
    state.source.url !== input.url ||
    state.source.fileName !== input.fileName ||
    state.source.mimeType !== input.mimeType ||
    state.source.load !== input.load
  )
    return input.loadingFallback ?? null;
  if (!state.document) return input.fallback ?? null;
  return (
    <ContentBoundary
      fallback={input.fallback}
      onError={(error) => report(false, false, error)}
    >
      <ContentReader
        {...input}
        document={state.document}
        onReady={() => {
          if (state.document?.metadata)
            metadataNotify.current?.(state.document.metadata);
          report(false, true);
        }}
      />
    </ContentBoundary>
  );
}

function ContentReader({
  document,
  variant,
  className,
  htmlLabels,
  officeLabels,
  onReady
}: {
  document: FileViewerContent;
  onReady: () => void;
  variant?: "card" | "embedded" | "window";
  className?: string;
  htmlLabels?: { preview: string; code: string; mode: string };
  officeLabels?: WorkspaceFileViewerOfficeLabels;
}) {
  const ready = useRef(onReady);
  ready.current = onReady;
  useEffect(() => {
    ready.current();
  }, [document]);
  const [mode, setMode] = useState<"preview" | "source">("preview");
  return (
    <div
      className={className}
      style={{
        height: "100%",
        minHeight: 0,
        display: "flex",
        flexDirection: "column"
      }}
    >
      {document.supportsSource && variant !== "card" && (
        <div className="flex h-11 shrink-0 items-center justify-end border-b border-[var(--border-1)] px-3">
          <SegmentBar
            ariaLabel={htmlLabels?.mode ?? "View mode"}
            value={mode}
            onValueChange={(value) => setMode(value as "preview" | "source")}
            size="compact"
            segments={[
              { value: "preview", label: htmlLabels?.preview ?? "Preview" },
              { value: "source", label: htmlLabels?.code ?? "Source" }
            ]}
          />
        </div>
      )}
      <div
        className={
          variant === "card"
            ? "min-h-0 flex-1 overflow-hidden"
            : "min-h-0 flex-1 overflow-auto overscroll-x-contain"
        }
      >
        <ContentBody
          document={document}
          labels={officeLabels}
          mode={mode}
          variant={variant}
        />
      </div>
    </div>
  );
}
function ContentBody({
  document,
  labels,
  mode,
  variant
}: {
  document: FileViewerContent;
  labels?: WorkspaceFileViewerOfficeLabels;
  mode: "preview" | "source";
  variant?: "card" | "embedded" | "window";
}) {
  return document.render({ mode, variant, labels });
}
class ContentBoundary extends Component<
  { children: ReactNode; fallback?: ReactNode; onError(error: Error): void },
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(error: Error) {
    this.props.onError(error);
  }
  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}
