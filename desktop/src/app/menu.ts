import type { BaseWindow, MenuItemConstructorOptions } from "electron";

import type { Messages } from "./i18n/messages.ts";

export interface MenuActions {
  /** Absent until there is a way to update; the item stays disabled. */
  readonly checkForUpdates?: () => void;
  /** Asks the workbench to open the settings it already has. */
  readonly openSettings: () => void;
  readonly openBrowser: () => void;
  /** Moves through the history of the workbench if `window` is the one showing it. */
  readonly navigate: (window: BaseWindow | undefined, step: "back" | "forward") => void;
}

/**
 * The window has a native title bar and no toolbar, so every navigation
 * affordance the page lacks has to live here: without a Back item, following a
 * same-origin link out of the workbench strands the user.
 *
 * Every item names its label: Electron's own labels for a role are English
 * whatever language the rest of the menu is in. An item's label is fixed once
 * built, so another language means another menu, and what an item does has to
 * come in through `actions` rather than be attached to it afterwards.
 */
export function appMenuTemplate(text: Messages["menu"], actions: MenuActions): MenuItemConstructorOptions[] {
  return [
    {
      label: "dokod",
      submenu: [
        { role: "about", label: text.about },
        // The standard shortcut lives on the application menu, so it still opens
        // settings while a text field is focused. The workbench does not register
        // the same keys; it only opens its existing dialog when this item asks.
        { id: "settings", label: text.settings, accelerator: "CmdOrCtrl+,", click: () => actions.openSettings() },
        {
          id: "check-for-updates",
          label: text.checkForUpdates,
          enabled: actions.checkForUpdates !== undefined,
          click: () => actions.checkForUpdates?.(),
        },
        { type: "separator" },
        { role: "hide", label: text.hide },
        { role: "hideOthers", label: text.hideOthers },
        { role: "unhide", label: text.showAll },
        { type: "separator" },
        { role: "quit", label: text.quit },
      ],
    },
    {
      label: text.edit,
      submenu: [
        { role: "undo", label: text.undo },
        { role: "redo", label: text.redo },
        { type: "separator" },
        { role: "cut", label: text.cut },
        { role: "copy", label: text.copy },
        { role: "paste", label: text.paste },
        { role: "selectAll", label: text.selectAll },
      ],
    },
    {
      label: text.view,
      submenu: [
        { role: "reload", label: text.reload },
        { role: "forceReload", label: text.forceReload },
        { type: "separator" },
        // Electron has no role for either.
        { id: "back", label: text.back, click: (_item, window) => actions.navigate(window, "back") },
        { id: "forward", label: text.forward, click: (_item, window) => actions.navigate(window, "forward") },
        { type: "separator" },
        { role: "resetZoom", label: text.actualSize },
        { role: "zoomIn", label: text.zoomIn },
        { role: "zoomOut", label: text.zoomOut },
        { type: "separator" },
        // The workbench has no place to raise a browsing surface, so the shell
        // owns the entry point. It opens the panel when the page can host one
        // and a window of its own when it cannot.
        { id: "open-browser", label: text.browser, accelerator: "CmdOrCtrl+Shift+B", click: () => actions.openBrowser() },
      ],
    },
  ];
}
