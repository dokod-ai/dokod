import { useId } from "react";

import { cn } from "#lib/utils";

/** What the failed surface holds: messages in a list, a document or record, or a conversation. */
export type ErrorScene = "mail" | "document" | "chat";

function SceneLines({ scene }: { scene: ErrorScene }) {
  if (scene === "mail") {
    return (
      <g transform="rotate(-9 45 31)">
        <rect x="17" y="15" width="52" height="34" rx="6" fill="var(--error-illo-paper)" />
        <path d="m18 19 21 16q4 3 8 0l21-16M18 46l16-14m31 14L52 32" />
      </g>
    );
  }
  if (scene === "chat") {
    return (
      <>
        <path
          d="M22 18h35a9 9 0 0 1 9 9v10q0 9-9 9H37L25 54l1-8h-4q-9 0-9-9V27q0-9 9-9Z"
          fill="var(--error-illo-fill)"
        />
        <g transform="rotate(7 55 23)">
          <path
            d="M37 8h34q8 0 8 8v12q0 8-8 8h-2l1 8-11-8H37q-8 0-8-8V16q0-8 8-8Z"
            fill="var(--error-illo-paper)"
          />
          <path d="M39 19h28M39 26h17" />
        </g>
      </>
    );
  }
  return (
    <>
      <g transform="rotate(-10 40 28)">
        <rect x="20" y="9" width="43" height="37" rx="5" fill="var(--error-illo-fill)" />
      </g>
      <rect x="24" y="12" width="44" height="37" rx="5" fill="var(--error-illo-paper)" />
      <path d="M32 21h18M32 28h26M32 35h13" />
    </>
  );
}

/** Pale blue line drawing of the failed surface. Size it through the width; the ratio is 3:2. */
export function ErrorIllo({
  scene,
  className,
}: {
  scene: ErrorScene;
  className?: string;
}) {
  const gapId = `error-illo-${useId().replace(/[^\w-]/g, "")}`;
  return (
    <svg
      aria-hidden="true"
      data-slot="error-illo"
      data-scene={scene}
      viewBox="0 0 96 64"
      fill="none"
      stroke="var(--error-illo-line)"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth="1.65"
      className={cn("h-auto shrink-0", className)}
    >
      {/* Keeps a gap around the badge on any background. */}
      <mask id={gapId} maskUnits="userSpaceOnUse" x="0" y="0" width="96" height="64">
        <rect width="96" height="64" fill="white" stroke="none" />
        <circle cx="67" cy="43" r="13.5" fill="black" stroke="none" />
      </mask>
      <g mask={`url(#${gapId})`}>
        <ellipse cx="47" cy="55" rx="31" ry="2.6" fill="var(--error-illo-fill)" stroke="none" />
        <path d="m9 20-4-2m9-4-2-5m66 4 3-4M80 19l5-1" opacity=".6" />
        <SceneLines scene={scene} />
      </g>
      <circle cx="67" cy="43" r="11" fill="var(--error-illo-fill)" />
      <path d={scene === "chat" ? "M62 43h3m4 0h3m-7-3v6m4-6v6" : "M67 37v6l4 2"} />
    </svg>
  );
}
