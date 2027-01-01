import {
  clipboard,
  Menu,
  shell,
  type BaseWindow,
  type MenuItemConstructorOptions,
  type WebContents,
} from "electron";

import {
  contextMenuTemplate,
  isExternalBrowserLink,
  isSafeImageDownloadUrl,
  type ContextMenuMode,
} from "./context-menu.ts";
import { text } from "./i18n/current.ts";

export interface ContextMenuOptions {
  /** `workbench` keeps blank areas quiet; `browser` exposes page-level navigation on blank areas. */
  readonly mode?: ContextMenuMode;
  /** Prevents the menu from opening (for example while an agent controls the tab). */
  readonly shouldBlock?: () => boolean;
}

/**
 * Shows the native context menu for hyperlinks, images, text selection, and
 * editable fields on a document surface. Pages that handle `contextmenu`
 * themselves call `preventDefault()` in the renderer and never emit this event.
 */
export function attachContextMenu(
  contents: WebContents,
  windowForMenu: () => BaseWindow | null,
  options: ContextMenuOptions = {},
): void {
  contents.on("context-menu", (event, params) => {
    if (options.shouldBlock?.()) {
      event.preventDefault();
      return;
    }
    const window = windowForMenu();
    if (!window || window.isDestroyed()) return;

    const history = contents.navigationHistory;
    const items = contextMenuTemplate(
      {
        ...params,
        mode: options.mode ?? "workbench",
        canGoBack: history.canGoBack(),
        canGoForward: history.canGoForward(),
      },
      text,
    );
    if (items.length === 0) return;

    const template: MenuItemConstructorOptions[] = items.map((item) => {
      if ("type" in item) return { type: item.type };
      if ("role" in item) return { role: item.role, label: item.label, enabled: item.enabled };
      switch (item.id) {
        case "replace-misspelling":
          return {
            label: item.label,
            click: () => {
              if (!contents.isDestroyed() && !options.shouldBlock?.()) {
                contents.replaceMisspelling(item.suggestion);
              }
            },
          };
        case "add-to-dictionary":
          return {
            label: item.label,
            click: () => {
              if (!contents.isDestroyed() && !options.shouldBlock?.()) {
                contents.session.addWordToSpellCheckerDictionary(item.word);
              }
            },
          };
        case "open-link-external":
        case "open-page-external":
          return {
            label: item.label,
            click: () => {
              if (options.shouldBlock?.()) return;
              if (isExternalBrowserLink(item.url)) {
                void shell.openExternal(item.url).catch(() => {});
              }
            },
          };
        case "copy-link":
        case "copy-image-link":
        case "copy-page-link":
          return {
            label: item.label,
            click: () => {
              clipboard.writeText(item.url);
            },
          };
        case "copy-image":
          return {
            label: item.label,
            click: () => {
              if (!contents.isDestroyed() && !options.shouldBlock?.()) {
                contents.copyImageAt(params.x, params.y);
              }
            },
          };
        case "save-image-as":
          return {
            label: item.label,
            click: () => {
              if (contents.isDestroyed() || options.shouldBlock?.()) return;
              if (isSafeImageDownloadUrl(item.url)) {
                contents.downloadURL(item.url);
              }
            },
          };
        case "browser-back":
          return {
            label: item.label,
            enabled: item.enabled,
            click: () => {
              if (!contents.isDestroyed() && !options.shouldBlock?.() && contents.navigationHistory.canGoBack()) {
                contents.navigationHistory.goBack();
              }
            },
          };
        case "browser-forward":
          return {
            label: item.label,
            enabled: item.enabled,
            click: () => {
              if (!contents.isDestroyed() && !options.shouldBlock?.() && contents.navigationHistory.canGoForward()) {
                contents.navigationHistory.goForward();
              }
            },
          };
        case "browser-reload":
          return {
            label: item.label,
            click: () => {
              if (!contents.isDestroyed() && !options.shouldBlock?.()) {
                contents.reload();
              }
            },
          };
      }
    });

    const menu = Menu.buildFromTemplate(template);
    menu.popup({
      window,
      ...(params.frame ? { frame: params.frame } : {}),
    });
  });
}
