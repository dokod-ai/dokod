import { Button } from "@dokod/ui-system/components/button";
import "./dokoPlayHint.css";

export function DokoPaw({ className, step }: { className: string; step?: number }) {
  return (
    <svg aria-hidden="true" className={className} data-step={step} viewBox="-11 -11 22 22" fill="currentColor">
      <path d="M-7 5C-7 2.8-4.1-1.7-1.4-1.85C1.7-2.3 6.8 2.35 6.8 5.2C6.8 8 4.5 9 2 8.4C.3 8-1 8.2-2.6 8.65C-5.2 9.35-7.5 7.5-7 5Z" />
      <ellipse cx="-8.2" cy="-2" rx="2.22" ry="3.28" transform="rotate(-28 -8.2 -2)" />
      <ellipse cx="-3.3" cy="-6.5" rx="2.35" ry="3.46" transform="rotate(-11 -3.3 -6.5)" />
      <ellipse cx="2.65" cy="-6.8" rx="2.35" ry="3.42" transform="rotate(11 2.65 -6.8)" />
      <ellipse cx="7.95" cy="-2.72" rx="2.15" ry="3.23" transform="rotate(27 7.95 -2.72)" />
    </svg>
  );
}

export function DokoAccent({ className }: { className: string }) {
  return (
    <svg aria-hidden="true" className={className} viewBox="0 0 20 20" stroke="currentColor" strokeWidth="3.35" strokeLinecap="round">
      <path d="M2.6 12.3L8.2 15.2M10.9 2.9L14.1 9.5" />
    </svg>
  );
}

export function DokoPlayHint({ hint, visible, pressed, onEscape }: {
  hint: string;
  visible: boolean;
  pressed: boolean;
  onEscape: () => void;
}) {
  const key = hint.includes("Échap") ? "Échap" : "Esc";
  return (
    <span
      className="dokod-doko-play-hint"
      data-visible={visible || undefined}
      data-pressed={pressed || undefined}
    >
      <span className="dokod-doko-play-hint__float">
        <Button
          type="button"
          variant="ghost"
          className="dokod-doko-play-hint__key"
          aria-label={hint}
          aria-keyshortcuts="Escape"
          disabled={!visible || pressed}
          onPointerDown={event => event.stopPropagation()}
          onClick={event => {
            event.stopPropagation();
            onEscape();
          }}
        >
          <b>{key}</b>
          <DokoAccent className="dokod-doko-play-hint__accent" />
        </Button>
      </span>
    </span>
  );
}
