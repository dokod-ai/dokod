import { Component, useCallback, useEffect, useMemo, useRef, useState, type ErrorInfo, type ReactNode } from "react";
import { isRouteErrorResponse, useLocation, useNavigate, useRouteError } from "react-router";
import { Button } from "@dokod/ui-system/components/button";
import {
  CheckIcon,
  ChevronDownIcon,
  CopyIcon,
  DashboardIcon,
  RefreshIcon,
} from "@dokod/ui-system/icons";
import { finishBootLoader } from "../host/bootLoader";
import { signalTelemetry } from "./telemetry/signals";
import { formatDocumentTitle, useRouteDocumentTitle } from "../host/documentTitle";
import { getWorkbenchFallbackTitle, useDokodI18n, type DokodTranslateParams } from "../i18n";
import { DokodWordmark } from "./DokodWordmark";

type ErrorKind = "chunk" | "notFound" | "http" | "runtime";
type ErrorTone = "danger" | "info" | "warning";

interface ClassifiedAppError {
  kind: ErrorKind;
  tone: ErrorTone;
  httpStatus?: number;
  summary: string;
  stack: string;
}

const CHUNK_LOAD_ERROR_PATTERNS = [
  /failed to fetch dynamically imported module/i,
  /importing a module script failed/i,
  /error loading dynamically imported module/i,
  /loading chunk [\w-]+ failed/i,
  /loading css chunk [\w-]+ failed/i,
  /\bChunkLoadError\b/i,
];

const FALLBACK_COPY_EN: Record<string, string> = {
  "common.errorPage.badgeRuntime": "RUNTIME ERROR",
  "common.errorPage.badgeChunk": "NEW VERSION",
  "common.errorPage.badgeHttp": "HTTP {{status}}",
  "common.errorPage.runtimeTitle": "Something went wrong on this page",
  "common.errorPage.runtimeDescription":
    "Your computers and task data are safe. Reload this page to recover.",
  "common.errorPage.chunkTitle": "This didn't load",
  "common.errorPage.chunkDescription":
    "You may be offline, or the app was just updated. Check your connection and try again, or refresh the page. Your computers and task data are safe.",
  "common.errorPage.notFoundTitle": "Page not found",
  "common.errorPage.notFoundDescription":
    "This link may be outdated or the content may have been removed. Return to Workbench Home to continue.",
  "common.errorPage.reload": "Reload",
  "common.errorPage.refreshNow": "Refresh now",
  "common.errorPage.backHome": "Back to Home",
  "common.errorPage.copyDetails": "Copy error details",
  "common.errorPage.copied": "Copied",
  "common.errorPage.showDetails": "View error details",
  "common.errorPage.hideDetails": "Hide error details",
  "common.errorPage.pathLabel": "Path",
  "common.errorPage.timeLabel": "Time",
  "common.documentTitle.errorNotFound": "Page Not Found",
  "common.documentTitle.errorChunk": "Update Available",
  "common.documentTitle.errorRuntime": "Error",
};

const FALLBACK_COPY_ZH: Record<string, string> = {
  "common.errorPage.badgeRuntime": "RUNTIME ERROR",
  "common.errorPage.badgeChunk": "NEW VERSION",
  "common.errorPage.badgeHttp": "HTTP {{status}}",
  "common.errorPage.runtimeTitle": "页面遇到一点问题",
  "common.errorPage.runtimeDescription":
    "电脑和任务数据完好无损，重新加载即可恢复。",
  "common.errorPage.chunkTitle": "内容没加载出来",
  "common.errorPage.chunkDescription":
    "可能是网络断开，或应用刚刚更新。请检查网络后重试，或刷新页面，电脑和任务数据不受影响。",
  "common.errorPage.notFoundTitle": "没有找到这个页面",
  "common.errorPage.notFoundDescription":
    "链接可能已失效或内容已移除，可返回工作台主页继续操作。",
  "common.errorPage.reload": "重新加载",
  "common.errorPage.refreshNow": "立即刷新",
  "common.errorPage.backHome": "返回主页",
  "common.errorPage.copyDetails": "复制错误信息",
  "common.errorPage.copied": "已复制",
  "common.errorPage.showDetails": "查看错误详情",
  "common.errorPage.hideDetails": "收起错误详情",
  "common.errorPage.pathLabel": "路径",
  "common.errorPage.timeLabel": "时间",
  "common.documentTitle.errorNotFound": "页面未找到",
  "common.documentTitle.errorChunk": "应用已更新",
  "common.documentTitle.errorRuntime": "页面出错",
};

function interpolateFallback(template: string, params?: DokodTranslateParams): string {
  if (!params) return template;
  return template.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, key: string) => {
    const value = params[key];
    return value === undefined ? "" : String(value);
  });
}

function isZhBrowserLocale(): boolean {
  if (typeof document !== "undefined" && document.documentElement.lang.toLowerCase().startsWith("zh")) {
    return true;
  }
  if (typeof navigator !== "undefined" && navigator.language.toLowerCase().startsWith("zh")) {
    return true;
  }
  return false;
}

function isChunkLoadError(message: string, name?: string): boolean {
  const combined = name ? `${name}: ${message}` : message;
  return CHUNK_LOAD_ERROR_PATTERNS.some((pattern) => pattern.test(combined));
}

function formatUnknownErrorData(data: unknown): string {
  if (typeof data === "string") return data.trim();
  if (data && typeof data === "object") {
    try {
      return JSON.stringify(data, null, 2);
    } catch {
      return String(data);
    }
  }
  return data == null ? "" : String(data);
}

function classifyAppError(error: unknown): ClassifiedAppError {
  if (isRouteErrorResponse(error)) {
    const detail = formatUnknownErrorData(error.data);
    const header = `HTTP ${error.status}${error.statusText ? ` ${error.statusText}` : ""}`;
    const summary = detail ? `${header}: ${detail}` : header;
    if (error.status === 404) {
      return {
        kind: "notFound",
        tone: "warning",
        httpStatus: 404,
        summary,
        stack: "",
      };
    }
    return {
      kind: "http",
      tone: "danger",
      httpStatus: error.status,
      summary,
      stack: "",
    };
  }

  if (error instanceof Error) {
    const name = error.name || "Error";
    const message = error.message || "Unexpected error";
    const summary = `${name}: ${message}`;
    const stack = error.stack ? error.stack.trim() : "";
    if (isChunkLoadError(message, name)) {
      return {
        kind: "chunk",
        tone: "info",
        summary,
        stack,
      };
    }
    return {
      kind: "runtime",
      tone: "danger",
      summary,
      stack,
    };
  }

  const raw = formatUnknownErrorData(error) || "Unexpected application error";
  if (isChunkLoadError(raw)) {
    return {
      kind: "chunk",
      tone: "info",
      summary: raw,
      stack: "",
    };
  }

  return {
    kind: "runtime",
    tone: "danger",
    summary: raw,
    stack: "",
  };
}

function ErrorMascot({ kind }: { kind: ErrorKind }) {
  const tilt = kind === "chunk" ? "rotate-0" : kind === "notFound" ? "rotate-[6deg]" : "-rotate-[8deg]";
  return (
    <div className="relative flex size-16 items-center justify-center" aria-hidden="true">
      <span className="pointer-events-none absolute -inset-2 rounded-full border border-dashed border-[var(--border-2)] opacity-60" />
      <div
        className={`flex size-14 items-center justify-center rounded-full bg-[var(--text-primary)] text-[var(--background)] transition-transform ${tilt}`}
        style={{ boxShadow: "var(--shadow-floating)" }}
      >
        <svg width="34" height="20" viewBox="0 0 34 20" fill="none">
          {kind === "chunk" ? (
            <>
              <path
                d="M6.5 11.5C7.6 8.5 10.4 8.5 11.5 11.5"
                stroke="currentColor"
                strokeWidth="2.3"
                strokeLinecap="round"
              />
              <path
                d="M22.5 11.5C23.6 8.5 26.4 8.5 27.5 11.5"
                stroke="currentColor"
                strokeWidth="2.3"
                strokeLinecap="round"
              />
            </>
          ) : kind === "notFound" ? (
            <>
              <rect x="11" y="6.5" width="4.5" height="7" rx="2.25" fill="currentColor" />
              <rect x="23" y="6.5" width="4.5" height="7" rx="2.25" fill="currentColor" />
            </>
          ) : (
            <>
              <path
                d="M6 7L12 13M12 7L6 13"
                stroke="currentColor"
                strokeWidth="2.4"
                strokeLinecap="round"
              />
              <rect x="22" y="6.5" width="4.5" height="7" rx="2.25" fill="currentColor" />
            </>
          )}
        </svg>
      </div>
    </div>
  );
}

async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall back to execCommand copy below.
  }
  try {
    const textarea = document.createElement("textarea");
    textarea.value = text;
    textarea.setAttribute("readonly", "");
    textarea.style.position = "fixed";
    textarea.style.opacity = "0";
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

export interface AppErrorPageProps {
  error: unknown;
  onReset?: () => void;
  errorSource?: "app_boundary" | "route_boundary";
}

export function AppErrorPage({ error, onReset, errorSource = "app_boundary" }: AppErrorPageProps) {
  const { locale, t } = useDokodI18n();
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [capturedAt] = useState(() => new Date().toISOString());

  const tx = (key: string, params?: DokodTranslateParams): string => {
    try {
      const resolved = t(key, params);
      if (resolved && resolved !== key) return resolved;
    } catch {
      // Ignore i18n lookup failures in the error fallback itself.
    }
    const fallbackMap = isZhBrowserLocale() ? FALLBACK_COPY_ZH : FALLBACK_COPY_EN;
    const template = fallbackMap[key] ?? FALLBACK_COPY_EN[key] ?? key;
    return interpolateFallback(template, params);
  };

  const classified = useMemo(() => classifyAppError(error), [error]);
  const currentPath =
    typeof window !== "undefined" ? `${window.location.pathname}${window.location.search}` : "/";

  const badgeText =
    classified.kind === "chunk"
      ? tx("common.errorPage.badgeChunk")
      : classified.httpStatus
        ? tx("common.errorPage.badgeHttp", { status: classified.httpStatus })
        : tx("common.errorPage.badgeRuntime");

  const title =
    classified.kind === "chunk"
      ? tx("common.errorPage.chunkTitle")
      : classified.kind === "notFound"
        ? tx("common.errorPage.notFoundTitle")
        : tx("common.errorPage.runtimeTitle");

  const description =
    classified.kind === "chunk"
      ? tx("common.errorPage.chunkDescription")
      : classified.kind === "notFound"
        ? tx("common.errorPage.notFoundDescription")
        : tx("common.errorPage.runtimeDescription");

  const documentTitleSection =
    classified.kind === "chunk"
      ? tx("common.documentTitle.errorChunk")
      : classified.kind === "notFound"
        ? tx("common.documentTitle.errorNotFound")
        : tx("common.documentTitle.errorRuntime");
  useRouteDocumentTitle(
    formatDocumentTitle([documentTitleSection], {
      fallback: getWorkbenchFallbackTitle(locale),
    }),
  );

  const diagnosticReport = useMemo(() => {
    const lines = [
      "dokod Workbench Error Report",
      `Type: ${badgeText}`,
      `Path: ${currentPath}`,
      `Time: ${capturedAt}`,
      `Error: ${classified.summary}`,
    ];
    if (classified.stack) {
      lines.push("", "Stack:", classified.stack);
    }
    return lines.join("\n");
  }, [badgeText, capturedAt, classified.stack, classified.summary, currentPath]);

  const bootSignaledRef = useRef(false);

  useEffect(() => {
    if (!bootSignaledRef.current) {
      bootSignaledRef.current = true;
      signalTelemetry("failed", { stage: "render", error: classified });
      finishBootLoader({ immediate: true });
    }
    signalTelemetry("runtime_error", {
      source: errorSource,
      error,
      errorKind: classified.kind === "notFound" ? "not_found" : classified.kind,
      httpStatus: classified.httpStatus,
    });
  }, [classified, error, errorSource]);

  useEffect(() => {
    const hot = import.meta.hot;
    if (!hot || !onReset || classified.kind !== "runtime") return;
    const handleAfterUpdate = () => {
      onReset();
    };
    hot.on("vite:afterUpdate", handleAfterUpdate);
    return () => {
      hot.off("vite:afterUpdate", handleAfterUpdate);
    };
  }, [classified.kind, onReset]);

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 2000);
    return () => window.clearTimeout(timer);
  }, [copied]);

  const handleReload = () => {
    onReset?.();
    window.location.reload();
  };

  const handleBackHome = () => {
    onReset?.();
    window.location.assign("/");
  };

  const handleCopy = () => {
    void copyTextToClipboard(diagnosticReport).then((ok) => {
      if (ok) setCopied(true);
    });
  };

  const reloadLabel =
    classified.kind === "chunk" ? tx("common.errorPage.refreshNow") : tx("common.errorPage.reload");
  const homeLabel = tx("common.errorPage.backHome");
  const isNotFound = classified.kind === "notFound";

  return (
    <div
      role="alert"
      className="relative flex min-h-dvh w-full flex-col overflow-y-auto bg-[var(--background)] px-6 py-6 text-[var(--text-primary)] sm:px-8 sm:py-7"
      style={{
        backgroundImage:
          "radial-gradient(560px 280px at 50% 30%, color-mix(in srgb, var(--dokod-brand) 6%, transparent), transparent 72%)",
      }}
    >
      <header className="relative flex w-full items-center justify-between gap-4">
        <DokodWordmark
          className="h-[17px] w-auto text-[var(--text-primary)]"
          dotStyle={{ fill: "var(--dokod-brand)" }}
        />
        <div className="relative flex items-center">
          <div className="inline-flex items-center gap-1">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              aria-expanded={detailsOpen}
              onClick={() => setDetailsOpen((open) => !open)}
              className="h-7 px-2.5 text-[12px] font-normal text-[var(--text-tertiary)] hover:text-[var(--text-secondary)]"
            >
              <span>
                {detailsOpen ? tx("common.errorPage.hideDetails") : tx("common.errorPage.showDetails")}
              </span>
              <ChevronDownIcon
                className={`size-3.5 shrink-0 transition-transform duration-150 ${detailsOpen ? "rotate-180" : ""}`}
              />
            </Button>
            <span className="h-3 w-px bg-[var(--border-1)]" aria-hidden="true" />
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={handleCopy}
              className="h-7 px-2.5 text-[12px] font-normal text-[var(--text-tertiary)] hover:text-[var(--text-secondary)]"
            >
              {copied ? <CheckIcon className="size-3.5" /> : <CopyIcon className="size-3.5" />}
              <span>{copied ? tx("common.errorPage.copied") : tx("common.errorPage.copyDetails")}</span>
            </Button>
          </div>

          {detailsOpen ? (
            <div
              className="absolute top-[calc(100%+8px)] right-0 z-10 w-[min(460px,calc(100vw-3rem))] rounded-[var(--radius-card)] border border-[var(--border-1)] bg-[var(--card)] p-3.5 text-left"
              style={{ boxShadow: "var(--shadow-floating)" }}
            >
              <div className="mb-2 flex flex-wrap items-center gap-x-4 gap-y-1 font-[family-name:var(--font-mono-system)] text-[11px] text-[var(--text-tertiary)]">
                <span className="truncate">
                  {tx("common.errorPage.pathLabel")}: {currentPath}
                </span>
                <span>
                  {tx("common.errorPage.timeLabel")}: {capturedAt}
                </span>
              </div>
              <pre className="m-0 max-h-[240px] overflow-auto rounded-[var(--radius-control)] border border-[var(--border-1)] bg-[var(--surface-well)] p-3 font-[family-name:var(--font-mono-system)] text-[11.5px] leading-[1.55] break-all whitespace-pre-wrap text-[var(--text-secondary)]">
                {classified.stack || classified.summary}
              </pre>
            </div>
          ) : null}
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-[520px] flex-1 flex-col items-center justify-center py-12 text-center">
        <ErrorMascot kind={classified.kind} />

        <h1 className="m-0 mt-6 text-[21px] leading-[1.3] font-semibold tracking-[-0.02em] text-[var(--text-primary)]">
          {title}
        </h1>
        <p className="mt-2.5 mb-0 max-w-[480px] text-center text-[13.5px] leading-[1.65] text-[var(--text-secondary)]">
          {description}
        </p>

        <div className="mt-6 flex items-center justify-center">
          {isNotFound ? (
            <Button
              type="button"
              variant="default"
              size="default"
              className="rounded-full px-5"
              onClick={handleBackHome}
            >
              <DashboardIcon className="size-4" />
              <span>{homeLabel}</span>
            </Button>
          ) : (
            <Button
              type="button"
              variant="default"
              size="default"
              className="rounded-full px-5"
              onClick={handleReload}
            >
              <RefreshIcon className="size-4" />
              <span>{reloadLabel}</span>
            </Button>
          )}
        </div>
      </main>
    </div>
  );
}

export function RouteErrorPage() {
  const error = useRouteError();
  const location = useLocation();
  const navigate = useNavigate();
  const handleReset = useCallback(() => {
    navigate(`${location.pathname}${location.search}${location.hash}`, { replace: true });
  }, [location.hash, location.pathname, location.search, navigate]);
  return <AppErrorPage error={error} onReset={handleReset} errorSource="route_boundary" />;
}

interface AppErrorBoundaryProps {
  children: ReactNode;
}

interface AppErrorBoundaryState {
  hasError: boolean;
  error: unknown;
}

export class AppErrorBoundary extends Component<AppErrorBoundaryProps, AppErrorBoundaryState> {
  override state: AppErrorBoundaryState = { hasError: false, error: null };

  static getDerivedStateFromError(error: unknown): AppErrorBoundaryState {
    return { hasError: true, error };
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error("[dokod] Unhandled application error:", error, info.componentStack);
  }

  private handleReset = () => {
    this.setState({ hasError: false, error: null });
  };

  override render(): ReactNode {
    if (this.state.hasError) {
      return <AppErrorPage error={this.state.error} onReset={this.handleReset} errorSource="app_boundary" />;
    }
    return this.props.children;
  }
}
