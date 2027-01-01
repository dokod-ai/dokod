let sequence = 0;

export function nextThreadRequestSequence(): number {
  return ++sequence;
}
