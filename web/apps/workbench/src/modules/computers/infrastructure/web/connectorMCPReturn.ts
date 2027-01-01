const returnChannel = (state: string) => `dokod.connector-mcp.return.${state}`;

export function watchConnectorMCPReturn(
  redirectUrl: string,
  signal: AbortSignal,
  onReturn: () => void,
): void {
  let state: string | null = null;
  try {
    state = new URL(redirectUrl).searchParams.get("state");
  } catch {
    return;
  }
  if (!state || signal.aborted) return;
  const key = returnChannel(state);
  const channel = typeof BroadcastChannel === "undefined" ? undefined : new BroadcastChannel(key);
  let delivered = false;
  const complete = () => {
    if (delivered || signal.aborted) return;
    delivered = true;
    channel?.close();
    onReturn();
  };
  if (channel) channel.onmessage = ({ data }) => {
    if (data === "completed") complete();
  };
  window.addEventListener("message", ({ origin, data }) => {
    if (origin === window.location.origin && data === key) complete();
  }, { signal });
  window.addEventListener("storage", (event) => {
    if (event.key === key && event.newValue === "completed") complete();
  }, { signal });
  signal.addEventListener("abort", () => channel?.close(), { once: true });
}

export function signalConnectorMCPReturn(state: string): void {
  const key = returnChannel(state);
  window.opener?.postMessage(key, window.location.origin);
  if (typeof BroadcastChannel !== "undefined") {
    const channel = new BroadcastChannel(key);
    channel.postMessage("completed");
    channel.close();
  }
  try {
    window.localStorage.setItem(key, "completed");
    window.localStorage.removeItem(key);
  } catch {
    // Browsers can deny storage while allowing BroadcastChannel.
  }
}
