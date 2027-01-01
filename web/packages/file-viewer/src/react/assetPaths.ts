const base = (import.meta as ImportMeta & { env?: { BASE_URL: string } }).env?.BASE_URL ?? "/workbench/";
export const viewerStyles = `${base}file-viewer/styles/`;
export const localPreviewPath = `${base}file-preview.html`;
