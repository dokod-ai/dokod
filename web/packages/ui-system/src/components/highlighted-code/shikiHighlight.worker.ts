import { tokenizeCodeWithShiki, type CodeLine } from "./shikiCore";

export interface ShikiHighlightWorkerRequest {
  readonly id: number;
  readonly code: string;
  readonly language: string;
}

export interface ShikiHighlightWorkerResponse {
  readonly id: number;
  readonly lines: readonly CodeLine[] | null;
}

interface WorkerScopeLike {
  addEventListener(
    type: "message",
    listener: (event: MessageEvent<ShikiHighlightWorkerRequest>) => void
  ): void;
  postMessage(message: ShikiHighlightWorkerResponse): void;
}

const workerScope = globalThis as unknown as WorkerScopeLike;

workerScope.addEventListener(
  "message",
  (event: MessageEvent<ShikiHighlightWorkerRequest>) => {
    const request = event.data;
    if (!request || typeof request.id !== "number") return;
    void tokenizeCodeWithShiki(request.code, request.language).then(
      (lines) => {
        workerScope.postMessage({ id: request.id, lines });
      },
      () => {
        workerScope.postMessage({ id: request.id, lines: null });
      }
    );
  }
);
