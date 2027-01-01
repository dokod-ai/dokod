/**
 * Zero-dependency Web Audio synthesizer for dokod precision instrument UI feedback.
 * Disabled by default; enabled only when the user opts in via Settings.
 */

import {
  attachUiSoundDelegationWithDeps,
  isUiSoundEffect,
  parseUiSoundAttribute,
  resolveDelegatedUiSound,
  UI_SOUND_EFFECTS,
  type DelegatedElementLike,
  type DelegatedUiSoundKind,
  type DelegatedUiSoundResolution,
  type DelegationEventTargetLike,
  type UiSoundAttributeValue,
  type UiSoundEffect,
  type UiSoundPriority,
} from "./delegation";
import type { ImeKeyboardEventLike } from "#lib/ime";

export {
  isUiSoundEffect,
  parseUiSoundAttribute,
  resolveDelegatedUiSound,
  UI_SOUND_EFFECTS,
  type DelegatedElementLike,
  type DelegatedUiSoundKind,
  type DelegatedUiSoundResolution,
  type DelegationEventTargetLike,
  type UiSoundAttributeValue,
  type UiSoundEffect,
  type UiSoundPriority,
};

export interface PlayUiSoundOptions {
  volume?: number;
  force?: boolean;
  /**
   * Differentiates explicit component/business semantic cues (`"explicit"`)
   * from global delegated fallback cues (`"fallback"`). Defaults to `"explicit"`.
   */
  priority?: UiSoundPriority;
  /**
   * Optional originating DOM Event (or React SyntheticEvent with `nativeEvent`)
   * used for exact same-event deduplication.
   */
  event?: Event | { readonly nativeEvent?: Event } | null;
}

interface SynthVoice {
  /** Base frequency in Hz. */
  readonly hz: number;
  /** Optional target frequency for exponential pitch glide. */
  readonly toHz?: number;
  /** Duration in milliseconds. */
  readonly ms: number;
  /** Peak gain before master scaling. */
  readonly gain: number;
  /** Start offset in milliseconds. */
  readonly delayMs?: number;
  /** Attack time in milliseconds. */
  readonly attackMs?: number;
  /** Waveform when using an oscillator. */
  readonly wave?: OscillatorType;
  /** Optional filtered noise burst instead of pure oscillator. */
  readonly noiseFilter?: BiquadFilterType;
  /** Filter Q factor for noise voices. */
  readonly q?: number;
  /** Optional lowpass smoothing cutoff in Hz. */
  readonly lowpassHz?: number;
}

const UI_SOUND_GAIN_MULTIPLIER = 2;

const SOUND_PROFILES: Record<UiSoundEffect, readonly SynthVoice[]> = {
  /** Crisp micro-tick for segment switches and filter chips. */
  tick: [
    { hz: 2200, ms: 5, gain: 0.1125, noiseFilter: "bandpass", q: 2.8, attackMs: 1 },
    { hz: 760, toHz: 520, ms: 16, gain: 0.036, wave: "sine", attackMs: 1 },
  ],
  /** Mechanical toggle lever snapping cleanly over center. */
  lever: [
    { hz: 1550, ms: 5, gain: 0.135, noiseFilter: "bandpass", q: 2.2, attackMs: 1 },
    { hz: 490, toHz: 310, ms: 26, gain: 0.042, wave: "triangle", attackMs: 1, lowpassHz: 1100 },
    { hz: 2550, ms: 6, gain: 0.15, delayMs: 7, noiseFilter: "bandpass", q: 3.1, attackMs: 1 },
  ],
  /** Precision rotary dial ratchet detent. */
  ratchet: [
    { hz: 3100, ms: 4, gain: 0.1275, noiseFilter: "bandpass", q: 4.5, attackMs: 0.8 },
    { hz: 1080, toHz: 840, ms: 14, gain: 0.03, wave: "sine", attackMs: 1 },
  ],
  /** Warm damped detent for menu selections and checkbox confirmations. */
  detent: [
    { hz: 1850, ms: 5, gain: 0.105, noiseFilter: "bandpass", q: 2.4, attackMs: 1 },
    { hz: 620, toHz: 440, ms: 22, gain: 0.039, wave: "sine", attackMs: 1 },
  ],
  /** Light keycap plunge for primary CTAs. */
  press: [
    { hz: 1400, ms: 6, gain: 0.12, noiseFilter: "bandpass", q: 1.8, attackMs: 1 },
    { hz: 340, toHz: 210, ms: 24, gain: 0.048, wave: "sine", attackMs: 1 },
  ],
  /** Soft two-step harmonic settle for copy/save confirmations. */
  confirm: [
    { hz: 660, ms: 58, gain: 0.042, wave: "sine", attackMs: 3, lowpassHz: 1800 },
    { hz: 990, ms: 84, gain: 0.036, delayMs: 44, wave: "sine", attackMs: 4, lowpassHz: 2200 },
  ],
  /** Restrained instrument alert for validation errors or required action. */
  alert: [
    { hz: 420, toHz: 340, ms: 55, gain: 0.051, wave: "triangle", attackMs: 2, lowpassHz: 1200 },
    { hz: 320, toHz: 260, ms: 72, gain: 0.045, delayMs: 65, wave: "triangle", attackMs: 2, lowpassHz: 950 },
  ],
  /** Quiet descending hush for closing or disabling. */
  off: [
    { hz: 540, toHz: 290, ms: 46, gain: 0.039, wave: "sine", attackMs: 2, lowpassHz: 1200 },
  ],
};

/**
 * Crisp, soft three-note ascending major-triad chime (D5 -> F#5 -> A5) with
 * gentle octave overtone shimmer for background task completion.
 */
const TASK_COMPLETION_VOICES: readonly SynthVoice[] = [
  { hz: 587.33, ms: 145, gain: 0.0825, delayMs: 0, wave: "sine", attackMs: 5, lowpassHz: 2400 },
  { hz: 1174.66, ms: 95, gain: 0.018, delayMs: 0, wave: "sine", attackMs: 4, lowpassHz: 2800 },
  { hz: 739.99, ms: 165, gain: 0.087, delayMs: 85, wave: "sine", attackMs: 5, lowpassHz: 2600 },
  { hz: 1479.98, ms: 105, gain: 0.0165, delayMs: 85, wave: "sine", attackMs: 4, lowpassHz: 3000 },
  { hz: 880.0, ms: 260, gain: 0.096, delayMs: 170, wave: "sine", attackMs: 6, lowpassHz: 2800 },
  { hz: 1760.0, ms: 160, gain: 0.018, delayMs: 170, wave: "sine", attackMs: 5, lowpassHz: 3200 },
];

let soundEnabled = false;
let taskCompletionSoundEnabled = false;
let audioCtx: AudioContext | null = null;
let whiteNoiseBuffer: AudioBuffer | null = null;
let unlockListenersAttached = false;
let handledEvents = new WeakMap<Event, UiSoundPriority>();
let capturedActivation: WeakRef<Event> | undefined;
let dragCue: { pointerId: number; target: WeakRef<EventTarget> } | undefined;

function currentActivation(): Event | undefined {
  // eventPhase returns to NONE even if propagation was stopped before bubbling
  // to the root. A weak reference keeps a detached target out of long-lived state.
  const event = capturedActivation?.deref();
  return event?.eventPhase ? event : undefined;
}

function unwrapNativeEvent(
  event: Event | { readonly nativeEvent?: Event } | null | undefined,
): Event | null {
  if (!event || typeof event !== "object") return null;
  if ("nativeEvent" in event && event.nativeEvent && typeof event.nativeEvent === "object") {
    return event.nativeEvent;
  }
  return event as Event;
}

/** Resets event deduplication state. Primarily for tests. */
export function resetUiSoundDeduplication(): void {
  handledEvents = new WeakMap<Event, UiSoundPriority>();
  capturedActivation = undefined;
  dragCue = undefined;
}

/**
 * Resets all runtime sound state (dedup, audio context, unlock listeners, and flags).
 * Primarily for deterministic unit tests.
 */
export function resetUiSoundState(): void {
  resetUiSoundDeduplication();
  detachUnlockListeners();
  soundEnabled = false;
  taskCompletionSoundEnabled = false;
  audioCtx = null;
  whiteNoiseBuffer = null;
}

function readDocumentFlag(attribute: string): boolean | null {
  if (typeof document === "undefined") return null;
  const attr = document.documentElement.getAttribute(attribute);
  if (attr === "on") return true;
  if (attr === "off") return false;
  return null;
}

function handleGestureUnlock(): void {
  const ctx = getAudioContext();
  if (!ctx) return;
  if (ctx.state === "suspended") {
    void ctx.resume().then(
      () => {
        if (ctx.state === "running") {
          detachUnlockListeners();
        }
      },
      () => {},
    );
    return;
  }
  if (ctx.state === "running") {
    detachUnlockListeners();
  }
}

function detachUnlockListeners(): void {
  if (!unlockListenersAttached || typeof window === "undefined") return;
  unlockListenersAttached = false;
  window.removeEventListener("pointerdown", handleGestureUnlock, true);
  window.removeEventListener("keydown", handleGestureUnlock, true);
}

/**
 * Arms a passive one-time gesture unlock when background audio notifications
 * are enabled so async task completion chimes can play even when interactive
 * UI sounds are disabled.
 */
function ensureAudioUnlockArmed(): void {
  if (unlockListenersAttached || typeof window === "undefined") return;
  if (audioCtx && audioCtx.state === "running") return;
  unlockListenersAttached = true;
  window.addEventListener("pointerdown", handleGestureUnlock, { capture: true, passive: true });
  window.addEventListener("keydown", handleGestureUnlock, { capture: true, passive: true });
}

export function isUiSoundEnabled(): boolean {
  const domFlag = readDocumentFlag("data-ui-sound");
  return domFlag !== null ? domFlag : soundEnabled;
}

export function setUiSoundEnabled(enabled: boolean): void {
  soundEnabled = enabled;
  if (typeof document !== "undefined") {
    document.documentElement.setAttribute("data-ui-sound", enabled ? "on" : "off");
  }
  if (enabled) {
    ensureAudioUnlockArmed();
  }
}

export function isTaskCompletionSoundEnabled(): boolean {
  const domFlag = readDocumentFlag("data-task-completion-sound");
  return domFlag !== null ? domFlag : taskCompletionSoundEnabled;
}

export function setTaskCompletionSoundEnabled(enabled: boolean): void {
  taskCompletionSoundEnabled = enabled;
  if (typeof document !== "undefined") {
    document.documentElement.setAttribute("data-task-completion-sound", enabled ? "on" : "off");
  }
  if (enabled) {
    ensureAudioUnlockArmed();
  }
}

function getAudioContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  const Ctor =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  if (!audioCtx) {
    audioCtx = new Ctor();
  }
  return audioCtx;
}

function getNoiseBuffer(ctx: AudioContext): AudioBuffer {
  if (whiteNoiseBuffer && whiteNoiseBuffer.sampleRate === ctx.sampleRate) {
    return whiteNoiseBuffer;
  }
  const length = Math.max(1, Math.floor(ctx.sampleRate * 1.5));
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const channel = buffer.getChannelData(0);
  for (let i = 0; i < length; i += 1) {
    channel[i] = Math.random() * 2 - 1;
  }
  whiteNoiseBuffer = buffer;
  return buffer;
}

function scheduleVoiceList(
  ctx: AudioContext,
  voices: readonly SynthVoice[],
  volume: number,
): void {
  try {
    const baseTime = ctx.currentTime + 0.004;

    for (const voice of voices) {
      const start = baseTime + (voice.delayMs ?? 0) / 1000;
      const durationSec = Math.max(0.003, voice.ms / 1000);
      const end = start + durationSec;

      let source: AudioScheduledSourceNode;
      let node: AudioNode;

      if (voice.noiseFilter) {
        const bufferSource = ctx.createBufferSource();
        bufferSource.buffer = getNoiseBuffer(ctx);
        bufferSource.loop = true;

        const filter = ctx.createBiquadFilter();
        filter.type = voice.noiseFilter;
        filter.frequency.setValueAtTime(voice.hz, start);
        if (voice.toHz) {
          filter.frequency.exponentialRampToValueAtTime(Math.max(20, voice.toHz), end);
        }
        if (voice.q !== undefined) {
          filter.Q.value = voice.q;
        }
        bufferSource.connect(filter);
        source = bufferSource;
        node = filter;
      } else {
        const osc = ctx.createOscillator();
        osc.type = voice.wave ?? "sine";
        osc.frequency.setValueAtTime(voice.hz, start);
        if (voice.toHz) {
          osc.frequency.exponentialRampToValueAtTime(Math.max(20, voice.toHz), end);
        }
        source = osc;
        node = osc;
      }

      if (voice.lowpassHz) {
        const lowpass = ctx.createBiquadFilter();
        lowpass.type = "lowpass";
        lowpass.frequency.value = voice.lowpassHz;
        node.connect(lowpass);
        node = lowpass;
      }

      const gain = ctx.createGain();
      const attackSec = Math.min((voice.attackMs ?? 3) / 1000, durationSec * 0.55);
      const peak = Math.max(0.0002, voice.gain * volume);
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(peak, start + attackSec);
      gain.gain.exponentialRampToValueAtTime(0.0001, end);

      node.connect(gain).connect(ctx.destination);

      if (voice.noiseFilter) {
        (source as AudioBufferSourceNode).start(start, Math.random() * 0.8);
      } else {
        source.start(start);
      }
      source.stop(end + 0.015);
    }
  } catch {
    // Audio playback is strictly progressive enhancement; never break UI interaction.
  }
}

function playVoices(voices: readonly SynthVoice[], volume: number): void {
  if (volume <= 0) return;

  try {
    const ctx = getAudioContext();
    if (!ctx) return;
    if (ctx.state === "suspended") {
      void ctx.resume().then(
        () => {
          if (ctx.state === "running") {
            detachUnlockListeners();
            scheduleVoiceList(ctx, voices, volume);
          }
        },
        () => {},
      );
      return;
    }
    detachUnlockListeners();
    scheduleVoiceList(ctx, voices, volume);
  } catch {
    // Audio playback is strictly progressive enhancement; never break UI interaction.
  }
}

/**
 * Plays a precision synthesized UI sound effect. Must be triggered from a user
 * gesture so the browser AudioContext can run. Explicit cues and delegated
 * fallbacks share the activation even when a callback omits its event.
 *
 * Returns `true` if playback was triggered, or `false` if gated/suppressed.
 */
export function playUiSound(
  effect: UiSoundEffect,
  options?: PlayUiSoundOptions,
): boolean {
  if (!options?.force && !isUiSoundEnabled()) return false;
  const volume = Math.max(0, Math.min(1, options?.volume ?? 0.85));
  if (volume <= 0) return false;

  const priority: UiSoundPriority = options?.priority ?? "explicit";
  const nativeEvent = unwrapNativeEvent(options?.event);
  const activation = currentActivation();

  if (!options?.force) {
    const alreadyPlayed = (event: Event | null | undefined) => {
      if (!event) return false;
      const previous = handledEvents.get(event);
      return previous === "explicit" || (previous === "fallback" && priority === "fallback");
    };
    if (alreadyPlayed(nativeEvent) || alreadyPlayed(activation)) return false;
  }

  // A component may pass a custom event (e.g. menu selection) while the
  // original click is still propagating. Remember both identities.
  if (nativeEvent) handledEvents.set(nativeEvent, priority);
  if (activation) handledEvents.set(activation, priority);
  if (activation?.type === "pointermove" && activation.target && priority === "explicit") {
    dragCue = {
      pointerId: (activation as PointerEvent).pointerId,
      target: new WeakRef(activation.target),
    };
  }

  playVoices(SOUND_PROFILES[effect], volume * UI_SOUND_GAIN_MULTIPLIER);
  return true;
}

/**
 * Attaches global fallback UI sound delegation (`click` and keyboard
 * `Enter`/`Space` on non-native `[role="button"]`) to a root container or
 * `document`. Automatically respects `isUiSoundEnabled()` and Layer 3 dedup.
 */
export function attachUiSoundDelegation(
  root: DelegationEventTargetLike,
  options?: { isImeEvent?: (event: ImeKeyboardEventLike) => boolean },
): () => void {
  const captureTypes = ["pointerdown", "pointercancel", "pointermove", "click", "keydown"];
  const captureActivation = (event: Event): void => {
    if (event.type === "pointerdown" || event.type === "pointercancel") {
      if ((event as PointerEvent).isPrimary) dragCue = undefined;
      return;
    }
    if (event.type === "pointermove") {
      const pointer = event as PointerEvent;
      if (!pointer.isPrimary || !(pointer.buttons & 1)) return;
    } else if (event.type === "click" && dragCue) {
      // A captured drag can play a cue before release. Consume only the
      // matching click's fallback, leaving explicit click handlers in control.
      const click = event as MouseEvent;
      if (
        click.detail > 0 &&
        click.target === dragCue.target.deref() &&
        (!("pointerId" in click) || click.pointerId === dragCue.pointerId)
      ) {
        handledEvents.set(event, "fallback");
        dragCue = undefined;
      }
    } else if (event.type === "keydown") {
      const { key } = event as KeyboardEvent;
      if (key !== "Enter" && key !== " ") return;
    }
    // A role button may synchronously call click() during keydown. Keep the
    // outer activation so the trailing keyboard fallback sees the same cue.
    if (!currentActivation()) capturedActivation = new WeakRef(event);
  };
  for (const type of captureTypes) root.addEventListener(type, captureActivation, true);
  const detach = attachUiSoundDelegationWithDeps(root, {
    isEnabled: isUiSoundEnabled,
    play: (effect, playOptions) => playUiSound(effect, playOptions),
    isImeEvent: options?.isImeEvent,
  });
  return () => {
    for (const type of captureTypes) root.removeEventListener(type, captureActivation, true);
    dragCue = undefined;
    detach();
  };
}

/**
 * Plays the dedicated three-note task completion chime. Governed solely by
 * `taskCompletionSoundEnabled` (independent of interactive UI sounds).
 */
export function playTaskCompletionSound(
  options?: { volume?: number; force?: boolean },
): void {
  if (!options?.force && !isTaskCompletionSoundEnabled()) return;
  const volume = Math.max(0, Math.min(1, options?.volume ?? 0.85));
  playVoices(TASK_COMPLETION_VOICES, volume);
}
