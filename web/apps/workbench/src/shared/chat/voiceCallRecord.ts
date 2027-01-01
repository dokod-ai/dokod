import type { VoiceCallRecord } from "@dokod/sdk";

function split(totalSeconds: number) {
  const hours = Math.floor(totalSeconds / 3600);
  return { hours, minutes: Math.floor(totalSeconds / 60) % 60, seconds: totalSeconds % 60 };
}

/** `1:35`, or `1:02:05` from an hour on. */
export function callClock(totalSeconds: number): string {
  const { hours, minutes, seconds } = split(totalSeconds);
  const two = (value: number) => String(value).padStart(2, "0");
  return hours > 0 ? `${hours}:${two(minutes)}:${two(seconds)}` : `${minutes}:${two(seconds)}`;
}

/** The same duration for a screen reader, which would read a clock as a time of day. */
export function callDurationInWords(totalSeconds: number, locale: string): string {
  const { hours, minutes, seconds } = split(totalSeconds);
  const unit = (value: number, name: "hour" | "minute" | "second") =>
    new Intl.NumberFormat(locale, { style: "unit", unit: name, unitDisplay: "long" }).format(value);
  return [
    ...(hours > 0 ? [unit(hours, "hour")] : []),
    ...(minutes > 0 ? [unit(minutes, "minute")] : []),
    ...(seconds > 0 || totalSeconds < 60 ? [unit(seconds, "second")] : []),
  ].join(" ");
}

/** Changes when the row has to be drawn again. */
export function voiceCallRecordSignature(call: VoiceCallRecord): string {
  return `call:${call.durationSeconds}:${call.summarizing ? 1 : 0}:${call.summary}`;
}
