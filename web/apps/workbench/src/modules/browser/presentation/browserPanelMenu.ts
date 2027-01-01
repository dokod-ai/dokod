import type { useDokodI18n } from "../../../i18n";
import type { DesktopBrowserImportStrings, DesktopBrowserMenuCommand, DesktopBrowserPanelBridge } from "../contract";

type I18n = ReturnType<typeof useDokodI18n>;

export type BrowserPanelMenuCommandId = "copy" | "external" | "import";
export type BrowserTabContextMenuCommandId =
  | "reload"
  | "copy"
  | "close"
  | "close-others"
  | "close-right"
  | "reopen-closed";

/** Native context menu for a local browser tab in the tab strip. */
export function browserTabContextMenuCommands(
  t: I18n["t"],
  options: {
    readonly hasUrl: boolean;
    readonly canReload: boolean;
    readonly canClose: boolean;
    readonly canCloseOthers: boolean;
    readonly canCloseRight: boolean;
    readonly canReopenClosed: boolean;
  },
): readonly (DesktopBrowserMenuCommand & { readonly id: BrowserTabContextMenuCommandId })[] {
  return [
    { id: "reload", label: t("workspaces.preview.reloadTitle"), enabled: options.canReload },
    { id: "copy", label: t("workspaces.preview.embedBlocked.copyLinkTitle"), enabled: options.hasUrl },
    { id: "close", label: t("workspaces.preview.desktopBrowserCloseTabAria"), enabled: options.canClose, separatorBefore: true },
    { id: "close-others", label: t("workspaces.preview.desktopBrowserCloseOtherTabs"), enabled: options.canCloseOthers },
    { id: "close-right", label: t("workspaces.preview.desktopBrowserCloseTabsToRight"), enabled: options.canCloseRight },
    { id: "reopen-closed", label: t("workspaces.preview.desktopBrowserReopenClosedTab"), enabled: options.canReopenClosed, separatorBefore: true },
  ];
}

/** The overflow menu of the browser panel, the same for a tab of this computer and one of the cloud Browser, which adds its picture info. */
export function browserPanelMenuCommands(
  t: I18n["t"],
  { hasUrl, hasImported }: { readonly hasUrl: boolean; readonly hasImported: boolean },
): readonly (DesktopBrowserMenuCommand & { readonly id: BrowserPanelMenuCommandId })[] {
  return [
    { id: "copy", label: t("workspaces.preview.embedBlocked.copyLinkTitle"), enabled: hasUrl },
    { id: "external", label: t("workspaces.preview.openExternalTitle"), enabled: hasUrl },
    // Until the first import it is a button next to the menu.
    ...(hasImported
      ? [{ id: "import", label: t("workspaces.preview.importBrowserDataTitle"), enabled: true, separatorBefore: true } as const]
      : []),
  ];
}

/**
 * The menu is drawn by the shell: a native menu paints above the native page
 * view, so the site stays visible while the menu is open.
 */
export function showBrowserPanelMenu(
  bridge: DesktopBrowserPanelBridge,
  button: HTMLElement,
  commands: readonly DesktopBrowserMenuCommand[],
): Promise<string | null> {
  const rect = button.getBoundingClientRect();
  return bridge.showMenu(commands, { x: rect.left, y: rect.top, width: rect.width, height: rect.height });
}

/**
 * The import dialog is drawn by the shell, above the page, so the page hands
 * it its words: `{{browser}}` stays untouched until the dialog knows which
 * browser it is talking about.
 */
export function browserImportStrings(t: I18n["t"], locale: I18n["locale"]): DesktopBrowserImportStrings {
  return {
    lang: locale,
    // The dialog sits on top of the page, so it borrows the page's theme; with
    // no explicit theme it follows the system, the way the rest of the app does.
    theme: document.documentElement.dataset.theme ?? "",
    title: t("workspaces.preview.importBrowserDialogTitle"),
    subtitle: t("workspaces.preview.importBrowserDialogDescription"),
    close: t("common.actions.close"),
    hint: t("workspaces.preview.importBrowserCloseHint"),
    passwords: t("workspaces.preview.importBrowserPasswordsLabel"),
    cookies: t("workspaces.preview.importBrowserCookiesLabel"),
    empty: t("workspaces.preview.importBrowserEmpty"),
    cancel: t("common.actions.cancel"),
    confirm: t("workspaces.preview.importBrowserConfirm"),
    importing: t("workspaces.preview.importBrowserImporting"),
    done: t("workspaces.preview.importBrowserDoneToast"),
    passwordsUnavailable: t("workspaces.preview.importBrowserPasswordsUnavailable"),
    passwordsBackedUp: t("workspaces.preview.importBrowserPasswordsBackedUp"),
    passwordsUnreadable: t("workspaces.preview.importBrowserPasswordsUnreadable"),
    passwordsWriteFailed: t("workspaces.preview.importBrowserPasswordsWriteFailed"),
    errorKeychain: t("workspaces.preview.importBrowserKeychainError"),
    errorNothingSelected: t("workspaces.preview.importBrowserNothingSelected"),
    errorSourceMissing: t("workspaces.preview.importBrowserSourceMissing"),
    errorFailed: t("workspaces.preview.importBrowserFailed"),
    errorUpload: t("workspaces.preview.importBrowserUploadFailed"),
  };
}
