interface NetworkInformationLike {
  readonly saveData?: boolean;
  readonly effectiveType?: string;
}

function readNetworkConnection(): NetworkInformationLike | null {
  if (typeof navigator === "undefined") return null;
  const candidate = (navigator as Navigator & { connection?: NetworkInformationLike }).connection;
  return candidate && typeof candidate === "object" ? candidate : null;
}

/** True when the user explicitly enabled Data Saver / Save-Data in the browser. */
export function isSaveDataEnabled(): boolean {
  return readNetworkConnection()?.saveData === true;
}

/**
 * True when speculative background preloading should be skipped to protect
 * constrained bandwidth (Data Saver or 2G / slow-2G connections).
 */
export function shouldSkipBackgroundPreload(): boolean {
  const connection = readNetworkConnection();
  if (!connection) return false;
  if (connection.saveData === true) return true;
  const effectiveType = connection.effectiveType?.toLowerCase();
  return effectiveType === "slow-2g" || effectiveType === "2g";
}
