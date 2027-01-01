import { viewerStyles } from "./assetPaths.ts";
const WORKSPACE_PDF_TOOLBAR_ACTIONS_SLOT = "workspace-pdf-toolbar-actions";
const WORKSPACE_PDF_TOOLBAR_ACTIONS_STYLE_ID =
  "workspace-pdf-toolbar-actions-style";

export const WORKSPACE_PDF_TOOLBAR_ACTIONS_CSS = `
[data-slot="${WORKSPACE_PDF_TOOLBAR_ACTIONS_SLOT}"] {
  display: inline-flex;
  align-items: center;
  flex: 0 0 auto;
  gap: 4px;
  margin-left: auto;
}
[data-slot="${WORKSPACE_PDF_TOOLBAR_ACTIONS_SLOT}"] [data-slot="button"] {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-height: 32px;
  padding: 0 12px;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: var(--text-secondary, #667085);
  cursor: pointer;
  font: inherit;
  font-size: 12px;
  font-weight: 600;
  white-space: nowrap;
}
[data-slot="${WORKSPACE_PDF_TOOLBAR_ACTIONS_SLOT}"] [data-slot="button"]:hover {
  background: var(--transparency-hover, rgba(16, 24, 40, 0.08));
  color: var(--text-primary, #101828);
}
[data-slot="${WORKSPACE_PDF_TOOLBAR_ACTIONS_SLOT}"] [data-slot="button"]:disabled {
  cursor: not-allowed;
  opacity: 0.45;
}
[data-slot="${WORKSPACE_PDF_TOOLBAR_ACTIONS_SLOT}"] svg {
  width: 16px;
  height: 16px;
  flex: 0 0 auto;
  pointer-events: none;
}
`;

type ToolbarOwner = ShadowRoot | HTMLElement;

/**
 * The upstream PDF renderer owns its toolbar and does not expose an action
 * slot. Keep the renderer's navigation controls intact and add a small host
 * at the end of that toolbar for the workspace-owned actions.
 */
export function ensureWorkspacePdfToolbarActionsHost(
  owner: ToolbarOwner
): HTMLElement | null {
  const toolbar = owner.querySelector(".pdf-toolbar");
  if (!(toolbar instanceof HTMLElement)) return null;

  const existing = Array.from(toolbar.children).find(
    (child) =>
      child instanceof HTMLElement &&
      child.dataset.slot === WORKSPACE_PDF_TOOLBAR_ACTIONS_SLOT
  );
  if (existing instanceof HTMLElement) return existing;

  const host = owner.ownerDocument.createElement("span");
  host.dataset.slot = WORKSPACE_PDF_TOOLBAR_ACTIONS_SLOT;
  const style = owner.ownerDocument.createElement("link");
  style.id = WORKSPACE_PDF_TOOLBAR_ACTIONS_STYLE_ID;
  style.rel = "stylesheet";
  style.href = `${viewerStyles}pdf-actions.css`;
  owner.append(style);
  toolbar.append(host);
  return host;
}

export function disposeWorkspacePdfToolbarActionsHost(
  host: HTMLElement | null
): void {
  if (!host) return;
  const owner = host.getRootNode();
  host.remove();
  if (owner instanceof ShadowRoot || owner instanceof HTMLElement) {
    owner.querySelector(`#${WORKSPACE_PDF_TOOLBAR_ACTIONS_STYLE_ID}`)?.remove();
  }
}
