import { mkdir, writeFile, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { navigatorCss } from "../packages/file-viewer/src/react/workspaceOfficePageNavigator.ts";
import { WORKSPACE_PDF_TOOLBAR_ACTIONS_CSS } from "../packages/file-viewer/src/react/workspacePdfToolbarActions.ts";
import { createWorkspaceFileViewerChromeSuppressionCss } from "../packages/file-viewer/src/react/workspaceFileViewerChromeSuppression.ts";
const dir = new URL("../packages/file-viewer/src/styles/", import.meta.url);
await mkdir(dir, { recursive: true });
const styles = new Map([
  ["office-navigation.css", navigatorCss],
  ["pdf-actions.css", WORKSPACE_PDF_TOOLBAR_ACTIONS_CSS],
  ...["card", "embedded", "window"].flatMap((value) =>
    ["plain.bin", "audio.mp3", "document.pdf", "code.txt"].map((file) => [
      "chrome-" + value + "-" + file.split(".")[0] + ".css",
      createWorkspaceFileViewerChromeSuppressionCss(value, file) ?? "",
    ]),
  ),
]);
for (const [name, css] of styles) {
  const file = new URL(name, dir),
    content = css
      .replaceAll("var(--background-1)", "var(--background-panel)")
      .replaceAll("var(--line-1)", "var(--border-1)");
  if (process.argv.includes("--check")) {
    if ((await readFile(file, "utf8")) !== content)
      throw new Error("Stale viewer CSS: " + fileURLToPath(file));
  } else await writeFile(file, content);
}
