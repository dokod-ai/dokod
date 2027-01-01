import type { MemoryClient, MemoryFile } from "@dokod/sdk";
import type { AssistantDocumentsPort, MemoryTreeFile } from "../../ports/documents";

function mapMemoryFiles(
  paths: readonly string[],
  files: readonly MemoryFile[],
): MemoryTreeFile[] {
  const byPath = new Map(files.map((item) => [item.path, item]));
  return paths.map((path) => {
    const file = byPath.get(path);
    return {
      path,
      content: file?.content ?? "",
      sha256: file?.sha256 ?? "",
      size: file?.size ?? 0,
    };
  });
}

export function createWebAssistantDocumentsApi(
  memory: MemoryClient,
): AssistantDocumentsPort {
  return {
    async listMemoryFiles(signal) {
      const res = await memory.listFiles(undefined, signal);
      return {
        revision: res.revision,
        files: res.files,
        updatedAt: res.updatedAt,
      };
    },
    async readMemoryFiles(paths, signal) {
      const reply = await memory.readFiles([...paths], signal);
      return mapMemoryFiles(paths, reply.files);
    },
    async readMemorySnapshot(paths, signal) {
      const reply = await memory.readFiles([...paths], signal, { includeManifest: true });
      return {
        files: mapMemoryFiles(paths, reply.files),
        manifestFiles: reply.manifestFiles ?? [],
      };
    },
    startMemoryEdit(input, signal) {
      return memory.startEdit(input, signal);
    },
    getMemoryEdit(id, signal) {
      return memory.getEdit(id, signal);
    },
    listActiveMemoryEdits(signal) {
      return memory.listActiveEdits(signal);
    },
    revertMemoryRevision(revision, paths, signal) {
      return memory.revertRevision(
        { revision, ...(paths?.length ? { paths: [...paths] } : {}) },
        signal,
      );
    },
  };
}
