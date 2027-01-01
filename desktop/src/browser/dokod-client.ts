/** Requests of the Electron main process to dokod-server, with the account of the app. */

export interface DokodSession {
  readonly dokodOrigin: string;
  readonly sessionId: string;
}

export interface DokodClientOptions {
  readonly getSession: () => Promise<DokodSession | undefined>;
  readonly fetch: typeof fetch;
  readonly timeoutMs?: number;
}

export type DokodReply =
  | { readonly ok: true; readonly data: Record<string, unknown> | undefined }
  /** `answered` when the Server itself refused, with its code as the reason. */
  | { readonly ok: false; readonly reason: string; readonly answered: boolean };

const DEFAULT_TIMEOUT_MS = 15_000;

export function postToDokod(options: DokodClientOptions, path: string, input: unknown): Promise<DokodReply> {
  return requestDokod(options, path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(input),
  });
}

export function getFromDokod(options: DokodClientOptions, path: string): Promise<DokodReply> {
  return requestDokod(options, path, { method: "GET", headers: {} });
}

async function requestDokod(
  options: DokodClientOptions,
  path: string,
  request: { readonly method: string; readonly headers: Record<string, string>; readonly body?: string },
): Promise<DokodReply> {
  const failed = (reason: string, answered = false): DokodReply => ({ ok: false, reason, answered });
  const login = await options.getSession().catch(() => undefined);
  if (!login?.dokodOrigin || !login.sessionId) return failed("unauthenticated");

  let response: Response;
  try {
    response = await options.fetch(new URL(path, login.dokodOrigin), {
      ...request,
      headers: { ...request.headers, cookie: "session_id=" + login.sessionId },
      credentials: "omit",
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.timeout(options.timeoutMs ?? DEFAULT_TIMEOUT_MS),
    });
  } catch {
    return failed("network_error");
  }
  if (!response.ok) return failed(`http_${response.status}`);

  let body: { code?: unknown; data?: Record<string, unknown> } | null;
  try {
    body = (await response.json()) as typeof body;
  } catch {
    return failed("invalid_json");
  }
  if (body?.code === "OK") return { ok: true, data: body.data };
  return typeof body?.code === "string" && body.code ? failed(body.code, true) : failed("unknown_error");
}
