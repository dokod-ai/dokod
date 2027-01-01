import type { Messages } from "./i18n/messages.ts";
import { opensExternally } from "./navigation.ts";

export type ContextMenuMode = "workbench" | "browser";

export interface ContextMenuEditFlags {
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  readonly canCut: boolean;
  readonly canCopy: boolean;
  readonly canPaste: boolean;
  readonly canSelectAll: boolean;
}

export interface ContextMenuInput {
  readonly linkURL: string;
  readonly srcURL: string;
  readonly pageURL: string;
  readonly mediaType: string;
  readonly hasImageContents: boolean;
  readonly selectionText: string;
  readonly isEditable: boolean;
  readonly misspelledWord: string;
  readonly dictionarySuggestions: readonly string[];
  readonly editFlags: ContextMenuEditFlags;
  readonly mode?: ContextMenuMode;
  readonly canGoBack?: boolean;
  readonly canGoForward?: boolean;
}

export type ContextMenuItem =
  | { readonly type: "separator" }
  | {
      readonly role:
        | "undo"
        | "redo"
        | "cut"
        | "copy"
        | "paste"
        | "pasteAndMatchStyle"
        | "selectAll";
      readonly label: string;
      readonly enabled?: boolean;
    }
  | { readonly id: "replace-misspelling"; readonly label: string; readonly suggestion: string }
  | { readonly id: "add-to-dictionary"; readonly label: string; readonly word: string }
  | { readonly id: "open-link-external"; readonly label: string; readonly url: string }
  | { readonly id: "copy-link"; readonly label: string; readonly url: string }
  | { readonly id: "copy-image"; readonly label: string }
  | { readonly id: "save-image-as"; readonly label: string; readonly url: string }
  | { readonly id: "copy-image-link"; readonly label: string; readonly url: string }
  | { readonly id: "browser-back"; readonly label: string; readonly enabled: boolean }
  | { readonly id: "browser-forward"; readonly label: string; readonly enabled: boolean }
  | { readonly id: "browser-reload"; readonly label: string }
  | { readonly id: "copy-page-link"; readonly label: string; readonly url: string }
  | { readonly id: "open-page-external"; readonly label: string; readonly url: string };

/**
 * Only http(s) links belong to an external browser. Other schemes are either
 * non-browser addresses (mailto/tel) or local/custom protocols that must not be
 * launched through `shell.openExternal`.
 */
export function isExternalBrowserLink(target: string): boolean {
  try {
    const { protocol } = new URL(target);
    return protocol === "http:" || protocol === "https:";
  } catch {
    return false;
  }
}

/**
 * Only web URLs without embedded credentials, page-scoped blobs, and explicit
 * `data:image/*` payloads may be passed to `webContents.downloadURL`.
 */
export function isSafeImageDownloadUrl(target: string): boolean {
  let url: URL;
  try {
    url = new URL(target);
  } catch {
    return false;
  }
  if (url.protocol === "http:" || url.protocol === "https:") {
    return url.username === "" && url.password === "";
  }
  if (url.protocol === "blob:") return true;
  if (url.protocol === "data:") return /^data:image\/[a-z0-9.+-]+[;,]/i.test(target);
  return false;
}

/**
 * Builds the native context menu for a right-click on a web surface.
 *
 * In `workbench` mode, returns an empty list when there is no link, image,
 * editable field, or text selection so right-clicking blank areas stays quiet.
 * In `browser` mode, blank areas expose page-level navigation and link actions.
 */
export function contextMenuTemplate(
  input: ContextMenuInput,
  text: Pick<Messages, "menu" | "toolbar" | "contextMenu">,
): readonly ContextMenuItem[] {
  const items: ContextMenuItem[] = [];
  const pushSection = (section: readonly ContextMenuItem[]): void => {
    if (section.length === 0) return;
    if (items.length > 0) items.push({ type: "separator" });
    items.push(...section);
  };

  const misspelledWord = input.misspelledWord.trim();
  const suggestions = input.dictionarySuggestions.map((entry) => entry.trim()).filter(Boolean);
  if (input.isEditable && misspelledWord !== "" && suggestions.length > 0) {
    pushSection([
      ...suggestions.map(
        (suggestion): ContextMenuItem => ({
          id: "replace-misspelling",
          label: suggestion,
          suggestion,
        }),
      ),
      { type: "separator" },
      {
        id: "add-to-dictionary",
        label: text.contextMenu.addToDictionary(misspelledWord),
        word: misspelledWord,
      },
    ]);
  }

  const linkUrl = input.linkURL.trim();
  if (linkUrl !== "") {
    const linkSection: ContextMenuItem[] = [];
    if (isExternalBrowserLink(linkUrl)) {
      linkSection.push({
        id: "open-link-external",
        label: text.toolbar.openExternal,
        url: linkUrl,
      });
    }
    if (opensExternally(linkUrl)) {
      linkSection.push({
        id: "copy-link",
        label: text.toolbar.copyLink,
        url: linkUrl,
      });
    }
    pushSection(linkSection);
  }

  if (input.mediaType === "image" && input.hasImageContents) {
    const imageSection: ContextMenuItem[] = [
      { id: "copy-image", label: text.contextMenu.copyImage },
    ];
    const srcUrl = input.srcURL.trim();
    if (srcUrl !== "") {
      if (isSafeImageDownloadUrl(srcUrl)) {
        imageSection.push({
          id: "save-image-as",
          label: text.contextMenu.saveImageAs,
          url: srcUrl,
        });
      }
      if (isExternalBrowserLink(srcUrl)) {
        imageSection.push({
          id: "copy-image-link",
          label: text.contextMenu.copyImageLink,
          url: srcUrl,
        });
      }
    }
    pushSection(imageSection);
  }

  if (input.isEditable) {
    pushSection([
      { role: "undo", label: text.menu.undo, enabled: input.editFlags.canUndo },
      { role: "redo", label: text.menu.redo, enabled: input.editFlags.canRedo },
      { type: "separator" },
      { role: "cut", label: text.menu.cut, enabled: input.editFlags.canCut },
      { role: "copy", label: text.menu.copy, enabled: input.editFlags.canCopy },
      { role: "paste", label: text.menu.paste, enabled: input.editFlags.canPaste },
      {
        role: "pasteAndMatchStyle",
        label: text.contextMenu.pasteAndMatchStyle,
        enabled: input.editFlags.canPaste,
      },
      { role: "selectAll", label: text.menu.selectAll, enabled: input.editFlags.canSelectAll },
    ]);
  } else if (input.selectionText.trim() !== "" && input.editFlags.canCopy) {
    pushSection([{ role: "copy", label: text.menu.copy, enabled: true }]);
  }

  if (items.length === 0 && input.mode === "browser") {
    pushSection([
      { id: "browser-back", label: text.menu.back, enabled: Boolean(input.canGoBack) },
      { id: "browser-forward", label: text.menu.forward, enabled: Boolean(input.canGoForward) },
      { id: "browser-reload", label: text.menu.reload },
    ]);
    const pageUrl = input.pageURL.trim();
    if (isExternalBrowserLink(pageUrl)) {
      pushSection([
        { id: "copy-page-link", label: text.contextMenu.copyPageLink, url: pageUrl },
        { id: "open-page-external", label: text.contextMenu.openPageExternal, url: pageUrl },
      ]);
    }
  }

  return items;
}
