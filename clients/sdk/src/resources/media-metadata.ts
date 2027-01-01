/**
 * Physical media dimensions (orientation-corrected) and optional video duration
 * extracted at write time on the server. Distinct from ImagePreview, which
 * describes the target transform bounding box of a server-signed preview image.
 */
export interface MediaMetadata {
  readonly width?: number;
  readonly height?: number;
  readonly durationMs?: number;
}

function positiveInt(value: unknown): number | undefined {
  if (typeof value === "number") {
    return Number.isSafeInteger(value) && value > 0 ? value : undefined;
  }
  if (typeof value === "string" && /^[1-9][0-9]*$/.test(value)) {
    const parsed = Number(value);
    return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : undefined;
  }
  return undefined;
}

export function decodeMediaMetadata(raw: {
  width?: unknown;
  height?: unknown;
  durationMs?: unknown;
}): MediaMetadata {
  const width = positiveInt(raw.width);
  const height = positiveInt(raw.height);
  const durationMs = positiveInt(raw.durationMs);
  return {
    ...(width !== undefined ? { width } : {}),
    ...(height !== undefined ? { height } : {}),
    ...(durationMs !== undefined ? { durationMs } : {}),
  };
}
