import { useEffect, useRef, useState } from "react";
import { BareIconButton } from "@dokod/ui-system/components/bare-icon-button";
import { Spinner } from "@dokod/ui-system/components/spinner";
import { CheckIcon, CloseIcon } from "@dokod/ui-system/icons/system-icons";
import { usePrefersReducedMotion } from "@dokod/ui-system/motion";
import { useDokodI18n } from "../../i18n";
import { QuickTooltip } from "../QuickTooltip";
import type { VoiceInputPhase } from "./voiceInputController";
import type { VoiceInputSession } from "./voiceInputEngine";

const LEVEL_INTERVAL_MS = 70;
/** How much of the full height the wave takes up while nobody speaks. */
const QUIET_SCALE = 0.55;
const STILL_SCALE = 0.4;

/** How much later each bar rises than the one before it; the lead has them all under way at once. */
const WAVE_STEP_MS = 130;
const WAVE_LEAD_MS = 4000;

/** How far back in the loudness history each bar looks, and how much of it the bar shows. */
interface Bar {
  readonly age: number;
  readonly gain: number;
}
/** The button's few bars pulse outwards from the middle. */
const BUTTON_BARS: readonly Bar[] = [
  { age: 2, gain: 0.5 },
  { age: 0, gain: 1 },
  { age: 1, gain: 0.85 },
  { age: 3, gain: 0.45 },
];
/** The capsule's row scrolls, newest on the right. */
const CAPSULE_BARS: readonly Bar[] = Array.from({ length: 16 }, (_, index) => ({ age: 15 - index, gain: 1 }));

/**
 * Bars that show the microphone is on. A CSS wave keeps them moving from the first moment, also
 * through pauses, and loudness makes it taller: `scale` multiplies the wave's `transform` and is
 * written straight to the DOM, so nothing re-renders.
 */
function LevelBars({ session, bars }: { session: VoiceInputSession | null; bars: readonly Bar[] }) {
  const ref = useRef<HTMLSpanElement>(null);
  const still = usePrefersReducedMotion();
  useEffect(() => {
    const row = ref.current;
    if (!row || !session) return;
    const history = new Array<number>(bars.length).fill(0);
    const draw = () => {
      // Quiet speech should still move the bars visibly.
      history.unshift(Math.pow(session.level(), 0.6));
      history.length = bars.length;
      bars.forEach(({ age, gain }, index) => {
        const bar = row.children[index] as HTMLElement;
        const level = history[age] * gain;
        bar.style.scale = `1 ${still ? STILL_SCALE : QUIET_SCALE + level * (1 - QUIET_SCALE)}`;
        bar.style.opacity = String(0.8 + level * 0.2);
      });
    };
    draw();
    const timer = window.setInterval(draw, LEVEL_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [bars, session, still]);
  return (
    <span ref={ref} className="chat-voice-bars" data-wave={(session && !still) || undefined} aria-hidden="true">
      {bars.map((_, index) => <span key={index} style={{ animationDelay: `${index * WAVE_STEP_MS - WAVE_LEAD_MS}ms` }} />)}
    </span>
  );
}

/** What the microphone button shows while a streaming model writes the words as they are spoken. */
export function VoiceInputButtonLevel({ session }: { session: VoiceInputSession | null }) {
  return session ? <LevelBars session={session} bars={BUTTON_BARS} /> : <Spinner size={14} />;
}

function Elapsed({ running }: { running: boolean }) {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    if (!running) return;
    const startedAt = Date.now();
    const timer = window.setInterval(() => setSeconds(Math.floor((Date.now() - startedAt) / 1000)), 250);
    return () => window.clearInterval(timer);
  }, [running]);
  return (
    <span className="chat-voice-capsule__time">
      {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}
    </span>
  );
}

/**
 * Takes the microphone button's place while an offline model records and then transcribes:
 * discard, the time and loudness so far, and finish. The layout follows T3 Code's recording pill.
 */
export function VoiceInputCapsule({
  phase, session, finishLabel, finishShortcut, onCancel, onFinish,
}: {
  phase: Exclude<VoiceInputPhase, "idle">;
  session: VoiceInputSession | null;
  finishLabel: string;
  finishShortcut: string;
  onCancel(): void;
  onFinish(): void;
}) {
  const { t } = useDokodI18n();
  const ref = useRef<HTMLSpanElement>(null);
  const listening = phase === "listening";
  const cancelLabel = t("common.actions.cancel");
  useEffect(() => {
    // The microphone button that was pressed is gone; keep the keyboard on what replaced it. The
    // capsule takes the focus itself, because focusing a button would open its tooltip.
    if (document.activeElement === document.body) ref.current?.focus({ preventScroll: true });
  }, []);
  return (
    <span
      ref={ref}
      className="chat-voice-capsule outline-none"
      data-phase={phase}
      data-testid="composer-voice-capsule"
      tabIndex={-1}
      onKeyDown={(event) => {
        if (event.key !== "Enter" || event.target !== event.currentTarget || !listening) return;
        event.preventDefault();
        onFinish();
      }}
    >
      <QuickTooltip label={`${cancelLabel} (Esc)`} side="top">
        <BareIconButton
          className="size-[var(--control-sm)] rounded-full text-[var(--text-secondary)]"
          aria-label={cancelLabel}
          onClick={onCancel}
        >
          <CloseIcon aria-hidden />
        </BareIconButton>
      </QuickTooltip>
      <span className="sr-only" role="status">{t(`common.chat.composer.voice.${phase}`)}</span>
      {phase === "transcribing" ? (
        <span className="chat-voice-capsule__transcribing" aria-hidden="true">
          <Spinner size={14} />
          <span className="truncate">{t("common.chat.composer.voice.transcribing")}</span>
        </span>
      ) : (
        <>
          <span className="chat-voice-capsule__dot" aria-hidden="true" />
          <Elapsed running={listening} />
          <LevelBars session={session} bars={CAPSULE_BARS} />
          <QuickTooltip label={finishShortcut ? `${finishLabel} (${finishShortcut})` : finishLabel} side="top">
            <BareIconButton
              className="chat-voice-capsule__finish size-[var(--control-sm)] rounded-full"
              aria-label={finishLabel}
              aria-disabled={!listening}
              onClick={() => { if (listening) onFinish(); }}
            >
              {listening ? <CheckIcon aria-hidden /> : <Spinner size={14} />}
            </BareIconButton>
          </QuickTooltip>
        </>
      )}
    </span>
  );
}
