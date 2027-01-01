import type {
  MemoryEditJob,
  MemoryFileEntry,
  MemoryRevisionReply,
  StartMemoryEditInput,
} from "@dokod/sdk";

export interface MemoryTreeFile {
  readonly path: string;
  readonly content: string;
  readonly sha256: string;
  readonly size: number;
}

export interface AssistantDocumentsPort {
  listMemoryFiles(signal: AbortSignal): Promise<{
    readonly revision: number;
    readonly files: readonly MemoryFileEntry[];
    readonly updatedAt: string;
  }>;
  readMemoryFiles(paths: readonly string[], signal: AbortSignal): Promise<MemoryTreeFile[]>;
  readMemorySnapshot(
    paths: readonly string[],
    signal: AbortSignal,
  ): Promise<{
    readonly files: MemoryTreeFile[];
    readonly manifestFiles: readonly MemoryFileEntry[];
  }>;
  startMemoryEdit?(input: StartMemoryEditInput, signal: AbortSignal): Promise<MemoryEditJob>;
  getMemoryEdit?(id: string, signal: AbortSignal): Promise<MemoryEditJob>;
  listActiveMemoryEdits?(signal: AbortSignal): Promise<MemoryEditJob[]>;
  revertMemoryRevision?(
    revision: number,
    paths: readonly string[] | undefined,
    signal: AbortSignal,
  ): Promise<MemoryRevisionReply>;
}
