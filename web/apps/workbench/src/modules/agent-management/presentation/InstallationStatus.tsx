import { useId } from "react";
import { RollingText } from "@dokod/ui-system/components/rolling-number";
import type { InstallationProgressPhase } from "../domain/installation";
import "./installationStatus.css";

function DownloadingGlyph() {
  const clipId = useId();
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 16 16"
      className="dokod-line-icon dokod-install-icon dokod-install-icon--download"
      fill="none"
    >
      <defs>
        <clipPath id={clipId}>
          <rect x="0" y="0.5" width="16" height="10.4" />
        </clipPath>
      </defs>
      <g clipPath={`url(#${clipId})`}>
        <g className="dokod-install-download-arrow">
          <g className="dokod-install-download-arrow-fade">
            <path
              d="M8 2.2v7.2m0 0L5.35 6.75M8 9.4l2.65-2.65"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </g>
        </g>
      </g>
      <path
        d="M3 10.75v1.5A1.25 1.25 0 0 0 4.25 13.5h7.5A1.25 1.25 0 0 0 13 12.25v-1.5"
        stroke="currentColor"
        strokeOpacity="0.72"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <line
        className="dokod-install-download-tray-glow"
        x1="5.25"
        y1="13.5"
        x2="10.75"
        y2="13.5"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
    </svg>
  );
}

function InstallingGlyph() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 16 16"
      className="dokod-install-icon dokod-install-icon--install"
      fill="none"
    >
      <rect
        className="dokod-install-block dokod-install-block--1"
        x="2.5"
        y="2.5"
        width="4.6"
        height="4.6"
        rx="1.25"
        fill="currentColor"
      />
      <rect
        className="dokod-install-block dokod-install-block--2"
        x="2.5"
        y="8.9"
        width="4.6"
        height="4.6"
        rx="1.25"
        fill="currentColor"
      />
      <rect
        className="dokod-install-block dokod-install-block--3"
        x="8.9"
        y="8.9"
        width="4.6"
        height="4.6"
        rx="1.25"
        fill="currentColor"
      />
      <rect
        className="dokod-install-block dokod-install-block--snap"
        x="8.9"
        y="2.5"
        width="4.6"
        height="4.6"
        rx="1.25"
        fill="currentColor"
      />
    </svg>
  );
}

function UninstallingGlyph() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 16 16"
      className="dokod-install-icon dokod-install-icon--uninstall"
      fill="none"
    >
      <rect
        className="dokod-uninstall-block dokod-uninstall-block--1"
        x="2.5"
        y="2.5"
        width="4.6"
        height="4.6"
        rx="1.25"
        fill="currentColor"
      />
      <rect
        className="dokod-uninstall-block dokod-uninstall-block--2"
        x="8.9"
        y="2.5"
        width="4.6"
        height="4.6"
        rx="1.25"
        fill="currentColor"
      />
      <rect
        className="dokod-uninstall-block dokod-uninstall-block--3"
        x="2.5"
        y="8.9"
        width="4.6"
        height="4.6"
        rx="1.25"
        fill="currentColor"
      />
      <rect
        className="dokod-uninstall-block dokod-uninstall-block--4"
        x="8.9"
        y="8.9"
        width="4.6"
        height="4.6"
        rx="1.25"
        fill="currentColor"
      />
    </svg>
  );
}

function WakingGlyph() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 16 16"
      className="dokod-line-icon dokod-install-icon"
      fill="none"
    >
      <path
        d="M11.6 10.6H5.2a2.5 2.5 0 0 1-.28-4.98A3.4 3.4 0 0 1 11.65 6.2a2.2 2.2 0 0 1-.05 4.4Z"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** Distinct micro-animations for Agent waking, downloading, installing, and uninstalling states. */
export function InstallationStatusIndicator({
  phase,
  label,
  compact = false,
  layout = "inline",
  meta,
}: {
  phase: Exclude<InstallationProgressPhase, null>;
  label: string;
  compact?: boolean;
  layout?: "inline" | "card";
  meta?: string;
}) {
  const glyph =
    phase === "downloading" ? (
      <DownloadingGlyph />
    ) : phase === "uninstalling" ? (
      <UninstallingGlyph />
    ) : phase === "waking" ? (
      <WakingGlyph />
    ) : (
      <InstallingGlyph />
    );

  if (layout === "card") {
    return (
      <div className="dokod-install-card" data-phase={phase}>
        <div className="dokod-install-card__top">
          <span className="dokod-install-card__lead">
            {glyph}
            <span className="dokod-install-status__label truncate">{label}</span>
          </span>
          {meta ? (
            <span className="dokod-install-card__meta">
              <RollingText text={meta} />
            </span>
          ) : null}
        </div>
        <div className="dokod-install-card__track-row" aria-hidden="true">
          {phase === "waking" ? (
            <span className="dokod-install-bar dokod-install-bar--glide">
              <span className="dokod-install-bar__fill" />
            </span>
          ) : phase === "uninstalling" ? (
            <span className="dokod-install-seg-track dokod-install-seg-track--uninstall">
              <span className="dokod-install-seg" data-state="drain" />
              <span className="dokod-install-seg" data-state="drain" />
              <span className="dokod-install-seg" />
            </span>
          ) : (
            <span className="dokod-install-seg-track">
              <span className="dokod-install-seg" data-state="done" />
              <span
                className="dokod-install-seg"
                data-state={phase === "downloading" ? "active" : "done"}
              />
              <span
                className="dokod-install-seg"
                data-state={phase === "installing" ? "active" : undefined}
              />
            </span>
          )}
        </div>
      </div>
    );
  }

  return (
    <span className="dokod-install-status" data-phase={phase}>
      {glyph}
      <span className="dokod-install-status__label">{label}</span>
      {compact ? null : phase === "downloading" || phase === "waking" ? (
        <span aria-hidden="true" className="dokod-install-stream">
          <span className="dokod-install-stream__bar" />
        </span>
      ) : (
        <span
          aria-hidden="true"
          className={
            phase === "uninstalling"
              ? "dokod-install-steps dokod-install-steps--reverse"
              : "dokod-install-steps"
          }
        >
          <span className="dokod-install-steps__seg" />
          <span className="dokod-install-steps__seg" />
          <span className="dokod-install-steps__seg" />
          <span className="dokod-install-steps__seg" />
        </span>
      )}
    </span>
  );
}
