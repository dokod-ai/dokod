export interface OrdinalBearingMessage {
  readonly ordinal: string | number;
}

export function computeMaxCanonicalOrdinal(
  messages: readonly OrdinalBearingMessage[],
): number {
  let maxOrdinal = 0;
  for (let i = 0; i < messages.length; i += 1) {
    const ordinal = Number(messages[i]!.ordinal);
    if (Number.isFinite(ordinal) && ordinal > maxOrdinal) {
      maxOrdinal = ordinal;
    }
  }
  return maxOrdinal;
}

export function advanceMaxCanonicalOrdinal(
  currentMax: number,
  prevOrdinalRaw: string | number | undefined,
  nextOrdinalRaw: string | number,
  allMessages: readonly OrdinalBearingMessage[],
): number {
  const nextOrdinal = Number(nextOrdinalRaw);
  if (Number.isFinite(nextOrdinal) && nextOrdinal > currentMax) {
    return nextOrdinal;
  }
  if (prevOrdinalRaw !== undefined) {
    const prevOrdinal = Number(prevOrdinalRaw);
    if (
      Number.isFinite(prevOrdinal) &&
      prevOrdinal === currentMax &&
      (!Number.isFinite(nextOrdinal) || nextOrdinal < currentMax)
    ) {
      return computeMaxCanonicalOrdinal(allMessages);
    }
  }
  return currentMax;
}
