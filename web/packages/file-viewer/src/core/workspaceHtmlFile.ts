export function isWorkspaceHtmlFile(
  fileName: string,
  mimeType?: string
): boolean {
  return isTextDocument(
    fileName,
    mimeType,
    ["html", "htm", "xhtml"],
    ["text/html", "application/xhtml+xml"]
  );
}

export function isWorkspaceMarkdownFile(
  fileName: string,
  mimeType?: string
): boolean {
  return isTextDocument(
    fileName,
    mimeType,
    ["md", "markdown"],
    ["text/markdown"]
  );
}

function isTextDocument(
  fileName: string,
  mimeType: string | undefined,
  extensions: string[],
  expectedMimes: string[]
): boolean {
  const name = fileName.split(/[\\/]/u).at(-1) ?? "";
  const dot = name.lastIndexOf(".");
  if (dot > 0 && dot < name.length - 1)
    return extensions.includes(name.slice(dot + 1).toLowerCase());
  const normalized = mimeType?.split(";", 1)[0]?.trim().toLowerCase() ?? "";
  return expectedMimes.includes(normalized);
}
