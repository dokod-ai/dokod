import { memo, useState, type ReactNode } from "react";
import { Badge } from "@dokod/ui-system/components/badge";
import { StatusBadge, type StatusBadgeTone } from "@dokod/ui-system/components/status-badge";
import { RollingText } from "@dokod/ui-system/components/rolling-number";
import { OverflowTooltip } from "@dokod/ui-system/components/tooltip";
import { isImageDecoded, markImageDecoded } from "../../../../shared/chat/imagePreloadCache";

function fallbackGlyphMark(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) return "?";
  const words = trimmed.split(/[\s\-_/]+/).filter(Boolean);
  if (/^[A-Za-z0-9]/.test(trimmed)) {
    if (words.length >= 2) {
      return `${words[0]![0] ?? ""}${words[1]![0] ?? ""}`.toUpperCase();
    }
    return trimmed.slice(0, 2).toUpperCase();
  }
  return Array.from(trimmed).slice(0, 1).join("");
}

/** Logos too dark to be seen on a dark card, which get a light tile there. */
const LIGHT_TILE_ON_DARK = new Set(["intercom"]);

export const ConnectorGlyph = memo(function ConnectorGlyph({
  name,
  iconUrl,
  invertOnDark = false,
}: {
  name: string;
  iconUrl: string;
  invertOnDark?: boolean;
}) {
  const lightTile = LIGHT_TILE_ON_DARK.has(name.trim().toLowerCase());
  const [failedUrl, setFailedUrl] = useState("");
  const [loadedUrl, setLoadedUrl] = useState(() =>
    iconUrl && isImageDecoded(iconUrl) ? iconUrl : "",
  );
  const showImage = Boolean(iconUrl) && failedUrl !== iconUrl;
  const imageReady = showImage && (loadedUrl === iconUrl || isImageDecoded(iconUrl));

  return (
    <span
      aria-hidden
      className={`dokod-connector-glyph relative flex shrink-0 items-center justify-center overflow-hidden ${imageReady ? (lightTile ? "dokod-connector-glyph--light-tile" : "") : "dokod-connector-glyph--fallback"}`}
    >
      {!imageReady && fallbackGlyphMark(name)}
      {showImage && (
        <img
          src={iconUrl}
          style={{ width: 24, height: 24 }}
          alt=""
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          onLoad={() => {
            markImageDecoded(iconUrl, null);
            setLoadedUrl(iconUrl);
          }}
          onError={() => setFailedUrl(iconUrl)}
          className={`${imageReady ? "" : "absolute opacity-0"} rounded-[4px] object-contain ${invertOnDark ? "dokod-connector-glyph-img--invert-dark" : ""}`}
        />
      )}
    </span>
  );
});

export interface ConnectorStatusBadge {
  readonly tone: StatusBadgeTone;
  readonly label: string;
}

export const ConnectorRowShell = memo(function ConnectorRowShell({
  name,
  category,
  badge,
  status,
  iconUrl,
  invertIconOnDark = false,
  subtitle,
  error,
  actions,
  card = false,
  spanClassName = "",
  connectedView = false,
  accountSummary,
  children,
}: {
  name: string;
  category?: string;
  badge?: string;
  status?: ConnectorStatusBadge | null;
  iconUrl: string;
  invertIconOnDark?: boolean;
  subtitle?: string;
  error?: string;
  actions: ReactNode;
  card?: boolean;
  spanClassName?: string;
  connectedView?: boolean;
  accountSummary?: ReactNode;
  children?: ReactNode;
}) {
  const indicator = status && (
    <StatusBadge
      tone={status.tone}
      label={<RollingText text={status.label} />}
      className={connectedView ? "bg-transparent px-0" : undefined}
    />
  );
  return (
    <li
      aria-label={name}
      className={`${spanClassName} ${
        card
          ? "dokod-connector-row flex min-h-[74px] min-w-0 flex-col justify-center rounded-[var(--radius-card)] border border-[var(--border-1)] bg-[var(--card)] p-4"
          : "dokod-connector-row flex min-h-[74px] min-w-0 flex-col justify-center rounded-[var(--radius-card)] border border-[var(--border-1)] bg-[var(--card)] p-4 transition-colors"
      }`}
    >
      <div className="dokod-connector-heading flex min-w-0 items-center justify-between gap-3">
        <div className="flex min-w-0 flex-1 items-center gap-3">
          <ConnectorGlyph name={name} iconUrl={iconUrl} invertOnDark={invertIconOnDark} />
          <div className="min-w-0 flex-1">
            <div className="flex min-w-0 flex-wrap items-center gap-1.5">
              <p className="m-0 truncate type-small-strong text-[var(--text-primary)]">{name}</p>
              {category && !connectedView ? (
                <Badge variant="secondary" className="bg-[var(--ink-wash-6)] text-[var(--text-secondary)]">
                  {category}
                </Badge>
              ) : null}
              {badge && connectedView ? (
                <span className="shrink-0 type-meta text-[var(--text-tertiary)]">{badge}</span>
              ) : badge ? (
                <Badge variant="secondary" className="bg-[var(--ink-wash-6)] text-[var(--text-secondary)]">
                  {badge}
                </Badge>
              ) : null}
              {!connectedView && indicator}
            </div>
            {accountSummary}
            {error ? (
              <OverflowTooltip label={error}>
                <p role="alert" className="dokod-connector-subtitle m-0 mt-1 truncate type-meta text-[var(--state-danger)]">
                  {error}
                </p>
              </OverflowTooltip>
            ) : !accountSummary && subtitle ? (
              <p className="dokod-connector-subtitle m-0 mt-1 truncate text-[12.5px] leading-[18px] text-[var(--text-secondary)]">
                {subtitle}
              </p>
            ) : null}
          </div>
        </div>
        <div className="dokod-connector-controls flex shrink-0 items-center gap-3">
          {connectedView && indicator}
          <div className="flex items-center gap-1.5">{actions}</div>
        </div>
      </div>
      {children}
    </li>
  );
});
