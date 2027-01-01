export interface BrowserTabAttentionOptions {
  readonly setAttentionPrefix: (prefix: string) => void;
}

export function bindBrowserTabAttention(
  doc: Document,
  read: () => { waitingLabel: string; unreadCount: number },
  options: BrowserTabAttentionOptions,
): { sync: () => void; dispose: () => void } {
  const icon = doc.querySelector<HTMLLinkElement>('link[rel="icon"][type="image/svg+xml"]');
  const originalIcon = icon?.getAttribute("href");
  const svg = originalIcon?.startsWith("data:image/svg+xml,")
    ? decodeURIComponent(originalIcon.slice("data:image/svg+xml,".length))
    : undefined;
  let prefix = "";
  let mark = "";

  function restore() {
    if (prefix) {
      prefix = "";
      options.setAttentionPrefix("");
    }
    if (mark && icon && originalIcon) {
      icon.setAttribute("href", originalIcon);
      mark = "";
    }
  }

  function sync() {
    if (!doc.hidden) {
      restore();
      return;
    }

    const { waitingLabel, unreadCount } = read();
    if (!waitingLabel && unreadCount === 0) {
      restore();
      return;
    }

    const nextPrefix = waitingLabel ? `[${waitingLabel}]` : `(${unreadCount})`;
    if (prefix !== nextPrefix) {
      prefix = nextPrefix;
      options.setAttentionPrefix(nextPrefix);
    }

    const nextMark = waitingLabel ? "!" : unreadCount > 9 ? "9+" : String(unreadCount);
    if (icon && svg && originalIcon && mark !== nextMark && doc.defaultView) {
      const theme = doc.defaultView.getComputedStyle(doc.documentElement);
      const fill = theme.getPropertyValue(waitingLabel ? "--status-warning-strong" : "--status-info-strong").trim();
      const ink = theme.getPropertyValue("--background").trim();
      const badge = `<circle cx="48" cy="16" r="16" fill="${fill}"/><text x="48" y="17" dominant-baseline="central" text-anchor="middle" font-family="sans-serif" font-size="18" font-weight="700" fill="${ink}">${nextMark}</text>`;
      icon.setAttribute("href", "data:image/svg+xml," + encodeURIComponent(svg.replace("</svg>", badge + "</svg>")));
      mark = nextMark;
    }
  }

  doc.addEventListener("visibilitychange", sync);
  sync();
  return {
    sync,
    dispose() {
      doc.removeEventListener("visibilitychange", sync);
      restore();
    },
  };
}
