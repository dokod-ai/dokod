import type { CodeLine, CodeToken } from "./shikiCore";
import type {
  ShikiHighlightWorkerRequest,
  ShikiHighlightWorkerResponse
} from "./shikiHighlight.worker";

export type { CodeLine, CodeToken };

/**
 * Colouring the code in an Agent's reply.
 *
 * The transcript streams, so this stays out of the render path: a block is
 * plain text until a highlight resolves, and results are memoised by language
 * and source. Tokenization runs inside a dedicated module Web Worker with a
 * bounded LIFO queue (so freshly visible blocks win over scrolled-past blocks)
 * and falls back smoothly to in-process tokenization when Workers are
 * unavailable.
 *
 * Both themes are tokenised in one pass, so switching light and dark never
 * re-highlights: each token carries both colours and CSS picks one.
 */

/** Languages an Agent actually emits, mapped from the fence's own name. */
const languageAliases: Readonly<Record<string, string>> = {
  bash: "shellscript",
  c: "c",
  "c++": "cpp",
  cpp: "cpp",
  cs: "csharp",
  csharp: "csharp",
  css: "css",
  diff: "diff",
  docker: "docker",
  dockerfile: "docker",
  go: "go",
  golang: "go",
  html: "html",
  java: "java",
  javascript: "javascript",
  js: "javascript",
  json: "json",
  json5: "json5",
  jsonc: "jsonc",
  jsx: "jsx",
  kotlin: "kotlin",
  kt: "kotlin",
  less: "less",
  lua: "lua",
  make: "make",
  makefile: "make",
  markdown: "markdown",
  md: "markdown",
  patch: "diff",
  php: "php",
  powershell: "powershell",
  ps1: "powershell",
  py: "python",
  python: "python",
  rb: "ruby",
  rs: "rust",
  ruby: "ruby",
  rust: "rust",
  scss: "scss",
  sh: "shellscript",
  shell: "shellscript",
  sql: "sql",
  swift: "swift",
  toml: "toml",
  ts: "typescript",
  tsx: "tsx",
  typescript: "typescript",
  xml: "xml",
  yaml: "yaml",
  yml: "yaml",
  zsh: "shellscript"
};

/** Past this, highlighting costs more than the colour is worth. */
const maxHighlightedLength = 20_000;
const maxCachedBlocks = 240;
const maxStreamingPendingBlocks = 16;
const maxInFlightJobs = 2;
const maxQueuedJobs = 48;

const cache = new Map<string, readonly CodeLine[]>();
const pending = new Map<string, Promise<readonly CodeLine[] | null>>();
const streamingPending = new Map<string, Promise<readonly CodeLine[] | null>>();

interface QueuedHighlightJob {
  readonly id: number;
  readonly key: string;
  readonly code: string;
  readonly language: string;
  readonly cacheResult: boolean;
  readonly streamKey?: string;
  readonly resolve: (lines: readonly CodeLine[] | null) => void;
  canceled: boolean;
}

let nextRequestId = 1;
let highlightWorker: Worker | null = null;
let workerDisabled = false;
const activeJobs = new Map<number, QueuedHighlightJob>();
const queuedJobs: QueuedHighlightJob[] = [];

function cacheKey(code: string, language: string): string {
  return `${language}::${code}`;
}

/** The shiki language for a fence's name, or null when we do not colour it. */
export function codeLanguage(name: string | undefined): string | null {
  if (!name) return null;
  return languageAliases[name.trim().toLowerCase()] ?? null;
}

/** Reads an already-highlighted block synchronously without suspending. */
export function peekCachedHighlight(
  code: string,
  language: string
): readonly CodeLine[] | null {
  if (code.length > maxHighlightedLength) return null;
  const key = cacheKey(code, language);
  const cached = cache.get(key);
  if (!cached) return null;
  cache.delete(key);
  cache.set(key, cached);
  return cached;
}

function writeCache(key: string, lines: readonly CodeLine[]): void {
  if (cache.has(key)) {
    cache.delete(key);
  } else if (cache.size >= maxCachedBlocks) {
    const oldest = cache.keys().next();
    if (!oldest.done) cache.delete(oldest.value);
  }
  cache.set(key, lines);
}

async function tokenizeInProcess(
  code: string,
  language: string
): Promise<readonly CodeLine[] | null> {
  try {
    const { tokenizeCodeWithShiki } = await import("./shikiCore");
    return await tokenizeCodeWithShiki(code, language);
  } catch {
    return null;
  }
}

function writePending(
  target: Map<string, Promise<readonly CodeLine[] | null>>,
  limit: number,
  key: string,
  promise: Promise<readonly CodeLine[] | null>
): void {
  if (target.has(key)) {
    target.delete(key);
  } else if (target.size >= limit) {
    const oldest = target.keys().next();
    if (!oldest.done) target.delete(oldest.value);
  }
  target.set(key, promise);
}

function finishJob(
  job: QueuedHighlightJob,
  lines: readonly CodeLine[] | null
): void {
  if (lines && job.cacheResult) {
    writeCache(job.key, lines);
  }
  job.resolve(lines);
}

function failOverWorkerToMainThread(): void {
  workerDisabled = true;
  if (highlightWorker) {
    try {
      highlightWorker.terminate();
    } catch {
      // Ignore cleanup errors on broken workers.
    }
    highlightWorker = null;
  }
  const orphaned = [...activeJobs.values()];
  activeJobs.clear();
  for (const job of orphaned) {
    if (job.canceled) continue;
    queuedJobs.push(job);
  }
  drainQueue();
}

function getHighlightWorker(): Worker | null {
  if (workerDisabled || typeof Worker === "undefined") {
    return null;
  }
  if (highlightWorker) {
    return highlightWorker;
  }
  try {
    const worker = new Worker(
      new URL("./shikiHighlight.worker.ts", import.meta.url),
      { type: "module" }
    );
    worker.addEventListener(
      "message",
      (event: MessageEvent<ShikiHighlightWorkerResponse>) => {
        const payload = event.data;
        if (!payload || typeof payload.id !== "number") return;
        const job = activeJobs.get(payload.id);
        if (!job) return;
        activeJobs.delete(payload.id);
        if (!job.canceled) {
          finishJob(job, payload.lines);
        }
        drainQueue();
      }
    );
    worker.addEventListener("error", () => {
      if (highlightWorker === worker) {
        failOverWorkerToMainThread();
      }
    });
    worker.addEventListener("messageerror", () => {
      if (highlightWorker === worker) {
        failOverWorkerToMainThread();
      }
    });
    highlightWorker = worker;
    return worker;
  } catch {
    workerDisabled = true;
    return null;
  }
}

function drainQueue(): void {
  while (activeJobs.size < maxInFlightJobs && queuedJobs.length > 0) {
    // LIFO scheduling prioritizes freshly visible or latest streamed blocks.
    const job = queuedJobs.pop()!;
    if (job.canceled) continue;
    const cached = cache.get(job.key);
    if (cached) {
      finishJob(job, cached);
      continue;
    }
    activeJobs.set(job.id, job);
    const worker = getHighlightWorker();
    if (worker) {
      const request: ShikiHighlightWorkerRequest = {
        id: job.id,
        code: job.code,
        language: job.language
      };
      try {
        worker.postMessage(request);
      } catch {
        failOverWorkerToMainThread();
        return;
      }
    } else {
      void tokenizeInProcess(job.code, job.language).then((lines) => {
        activeJobs.delete(job.id);
        if (!job.canceled) {
          finishJob(job, lines);
        }
        drainQueue();
      });
    }
  }
}

function cancelQueuedStreamingJobs(streamKey: string): void {
  for (let i = queuedJobs.length - 1; i >= 0; i -= 1) {
    const existing = queuedJobs[i]!;
    if (existing.streamKey === streamKey && !existing.canceled) {
      existing.canceled = true;
      queuedJobs.splice(i, 1);
      existing.resolve(null);
    }
  }
}

function enqueueHighlight(
  key: string,
  code: string,
  language: string,
  signal?: AbortSignal,
  cacheResult = true,
  streamKey?: string
): Promise<readonly CodeLine[] | null> {
  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve(null);
      return;
    }
    if (streamKey) {
      cancelQueuedStreamingJobs(streamKey);
    }
    const onAbort = () => {
      job.canceled = true;
      const queuedIndex = queuedJobs.indexOf(job);
      if (queuedIndex >= 0) queuedJobs.splice(queuedIndex, 1);
      job.resolve(null);
    };
    const job: QueuedHighlightJob = {
      id: nextRequestId++,
      key,
      code,
      language,
      cacheResult,
      streamKey,
      resolve: (lines) => {
        signal?.removeEventListener("abort", onAbort);
        resolve(lines);
      },
      canceled: false
    };
    signal?.addEventListener("abort", onAbort, { once: true });
    if (queuedJobs.length >= maxQueuedJobs) {
      // Shed the oldest stale queued request during rapid scrolling.
      const dropped = queuedJobs.shift();
      if (dropped && !dropped.canceled) {
        dropped.canceled = true;
        dropped.resolve(null);
      }
    }
    queuedJobs.push(job);
    drainQueue();
  });
}

/**
 * Resolves both themes' tokens for a block, or null when the block is too long
 * or the highlighter cannot load. Never throws: code without colour still
 * reads, code that never arrives does not.
 */
export async function highlightCode(
  code: string,
  language: string,
  options?: { signal?: AbortSignal }
): Promise<readonly CodeLine[] | null> {
  if (code.length > maxHighlightedLength) return null;
  const cached = peekCachedHighlight(code, language);
  if (cached) return cached;
  const key = cacheKey(code, language);
  const existing = pending.get(key);
  if (existing && !options?.signal) return existing;
  return enqueueHighlight(key, code, language, options?.signal);
}

/**
 * The one promise for a block's highlight, so a component can read it with
 * `use()` and get the same answer on every render instead of starting over.
 */
export function codeHighlight(
  code: string,
  language: string,
  options?: { streaming?: boolean; streamKey?: string }
): Promise<readonly CodeLine[] | null> {
  if (code.length > maxHighlightedLength) {
    return Promise.resolve(null);
  }
  const key = cacheKey(code, language);
  const cached = cache.get(key);
  if (cached) {
    const existing = pending.get(key);
    if (existing) {
      writePending(pending, maxCachedBlocks, key, existing);
      return existing;
    }
    const resolved = Promise.resolve(cached);
    writePending(pending, maxCachedBlocks, key, resolved);
    return resolved;
  }
  if (options?.streaming) {
    const knownStreaming = streamingPending.get(key);
    if (knownStreaming) return knownStreaming;
    const work = enqueueHighlight(
      key,
      code,
      language,
      undefined,
      false,
      options.streamKey
    );
    writePending(streamingPending, maxStreamingPendingBlocks, key, work);
    void work.then((lines) => {
      if (!lines && streamingPending.get(key) === work) {
        streamingPending.delete(key);
      }
    });
    return work;
  }
  if (options?.streamKey) {
    cancelQueuedStreamingJobs(options.streamKey);
  }
  const known = pending.get(key);
  if (known) return known;
  const work = enqueueHighlight(key, code, language, undefined, true);
  writePending(pending, maxCachedBlocks, key, work);
  void work.then((lines) => {
    if (!lines && pending.get(key) === work) pending.delete(key);
  });
  return work;
}
