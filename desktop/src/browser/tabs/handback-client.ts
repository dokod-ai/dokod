import { postToDokod, type DokodClientOptions } from "../dokod-client.ts";

export interface BrowserHandbackPayload {
  /** Who gets the tab, as dokod-browser named them: a Thread, or a session with an older AgentService. */
  readonly providerSessionId: string;
  readonly tabId: string;
  readonly epoch: number;
}

export type BrowserHandbackNotifyResult =
  | { readonly status: "continued"; readonly threadId: string; readonly inputId: string }
  | { readonly status: "not_continuable"; readonly reason: string; readonly threadId?: string }
  | { readonly status: "unavailable"; readonly reason: string };

/**
 * Notifies dokod-server directly from the Electron main process that the user
 * returned control of a local browser tab. Fails soft to `unavailable` when
 * offline or against a pre-deploy server so local handback stays usable.
 */
export async function notifyServerBrowserHandback(
  options: DokodClientOptions,
  payload: BrowserHandbackPayload,
): Promise<BrowserHandbackNotifyResult> {
  const reply = await postToDokod(options, "/v1/agent-execute/browser-handback", payload);
  if (!reply.ok) return { status: "unavailable", reason: reply.reason };

  const { data } = reply;
  if (data?.continued === true) {
    return {
      status: "continued",
      threadId: typeof data.threadId === "string" ? data.threadId : "",
      inputId: typeof data.inputId === "string" ? data.inputId : "",
    };
  }

  const reason =
    typeof data?.reason === "string" && data.reason ? data.reason : "thread_not_continuable";
  return {
    status: "not_continuable",
    reason,
    ...(typeof data?.threadId === "string" && data.threadId ? { threadId: data.threadId } : {}),
  };
}
