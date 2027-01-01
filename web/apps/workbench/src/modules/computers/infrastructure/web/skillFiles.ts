import { t } from "../../../../i18n";
import { isWorkflowSkill } from "../../../../shared/chat/workflowSkill";
import type { SkillArchive } from "../../domain/managedSkill";

const maxBytes = 32 << 20;
const maxFiles = 1024;
type Entry = { path: string; data: Uint8Array; mode?: number };

/** Local inspection never uploads unselected folders or needs a computer. */
export async function inspectSkillFiles(
  files: readonly File[],
): Promise<SkillArchive[]> {
  const { default: JSZip } = await import("jszip");
  const entries: Entry[] = [];
  for (const file of files) {
    if (file.size > maxBytes) throw new Error(t("computers.skills.errors.fileTooLarge"));
    if (!file.webkitRelativePath && file.name.toLowerCase().endsWith(".zip")) {
      const zip = await JSZip.loadAsync(await file.arrayBuffer());
      for (const item of Object.values(zip.files)) {
        if (item.dir) continue;
        const mode =
          typeof item.unixPermissions === "number"
            ? item.unixPermissions
            : undefined;
        if (mode && (mode & 0o170000) === 0o120000)
          throw new Error(t("computers.skills.errors.symlinksNotAllowed"));
        const data = await item.async("uint8array");
        if (data.byteLength > maxBytes)
          throw new Error(t("computers.skills.errors.extractedTooLarge"));
        entries.push({
          path: item.unsafeOriginalName ?? item.name,
          data,
          mode,
        });
      }
    } else {
      entries.push({
        path: file.webkitRelativePath || file.name,
        data: new Uint8Array(await file.arrayBuffer()),
      });
    }
  }
  for (const entry of entries) {
    if (
      entry.path.startsWith("/") ||
      entry.path
        .split("/")
        .some((part) => !part || part === ".." || part === ".") ||
      entry.path.includes("\\")
    )
      throw new Error(t("computers.skills.errors.invalidFilePath"));
  }
  const roots = entries
    .filter((entry) => entry.path.split("/").at(-1) === "SKILL.md")
    .map((entry) => entry.path.slice(0, -"SKILL.md".length))
    .sort((a, b) => a.length - b.length);
  if (!roots.length)
    throw new Error(t("computers.skills.errors.missingSkillMd"));
  if (
    roots.some((root, index) =>
      roots.slice(0, index).some((parent) => root.startsWith(parent)),
    )
  )
    throw new Error(t("computers.skills.errors.nestedSkills"));
  const result: SkillArchive[] = [];
  for (const root of roots) {
    const name = root.split("/").filter(Boolean).at(-1) || "imported-skill";
    // Importing one would make a Workflow, which only the create flow may do.
    if (isWorkflowSkill({ dir: name }))
      throw new Error(t("computers.skills.errors.workflowPrefix", { name }));
    const selected = entries.filter((entry) => entry.path.startsWith(root));
    if (selected.length > maxFiles)
      throw new Error(t("computers.skills.errors.tooManyFiles", { name }));
    if (selected.reduce((sum, item) => sum + item.data.byteLength, 0) > maxBytes)
      throw new Error(t("computers.skills.errors.extractedTooLarge"));
    const zip = new JSZip();
    for (const entry of selected) {
      const relative = entry.path.slice(root.length);
      if (relative.split("/").length > 7)
        throw new Error(t("computers.skills.errors.pathTooDeep", { name }));
      zip.file(`${name}/${relative}`, entry.data, {
        createFolders: false,
        unixPermissions:
          entry.mode ?? (relative.startsWith("scripts/") ? 0o100755 : 0o100644),
      });
    }
    const archive = await zip.generateAsync({
      type: "blob",
      mimeType: "application/zip",
      platform: "UNIX",
      compression: "DEFLATE",
    });
    if (archive.size > maxBytes)
      throw new Error(t("computers.skills.errors.fileTooLarge"));
    result.push({ id: String(result.length), name, archive });
  }
  return result;
}
