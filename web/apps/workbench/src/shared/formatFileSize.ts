const UNITS = ["B", "KB", "MB", "GB", "TB", "PB"] as const;

/**
 * File size as shown across the Workbench (`0 B`, `18.2 KB`, `3 MB`): 1024-based, rounded to at
 * most one decimal. Returns "" when the size is unknown.
 */
export function formatFileSize(raw: string | number | null | undefined): string {
  let bytes: bigint;
  if (typeof raw === "number") {
    if (!Number.isFinite(raw) || raw < 0) return "";
    bytes = BigInt(Math.floor(raw));
  } else {
    const trimmed = raw?.trim() ?? "";
    if (!/^\d+$/.test(trimmed)) return "";
    bytes = BigInt(trimmed);
  }
  if (bytes < 1024n) return `${bytes} B`;
  let unit = 1;
  let scale = 1024n;
  const tenths = () => (bytes * 10n + scale / 2n) / scale;
  // Compare the rounded value so 1,048,575 bytes reads `1 MB`, not `1024 KB`.
  while (unit < UNITS.length - 1 && tenths() >= 10_240n) {
    unit += 1;
    scale *= 1024n;
  }
  return `${Number(tenths()) / 10} ${UNITS[unit]}`;
}
