import type { DokodSocketFactory } from "../transport/socket.js";
import type {
  VoiceCallApproval,
  VoiceCallApprovalOption,
  VoiceCallEvent,
  VoiceCallTransport,
} from "./voice-call-contract.js";

const path = "/v1/assistant/voice/stream";
/** The server refuses a longer binary message: 20 ms of 16 kHz mono 16-bit audio. */
const frameBytes = 640;

/** dokod's voice stream: the first message names the Thread, then binary messages carry audio both ways. */
export function createVoiceCallTransport(
  createSocket: DokodSocketFactory,
  origin: string,
): VoiceCallTransport {
  return {
    open({ threadId, voice, resumed }, onEvent, onClosed) {
      const url = new URL(path, origin);
      url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
      const socket = createSocket(url.href);
      socket.binaryType = "arraybuffer";
      let done = false;
      const write = (data: string | ArrayBuffer) => {
        if (!done && socket.readyState === 1) socket.send(data);
      };
      socket.addEventListener("open", () => {
        write(JSON.stringify({
          type: "start",
          thread_id: threadId,
          ...(voice ? { voice } : {}),
          ...(resumed ? { resumed: true } : {}),
        }));
      });
      socket.addEventListener("message", ({ data }) => {
        if (done) return;
        const event = parse(data);
        if (event) onEvent(event);
      });
      // Browsers always follow `error` with `close`, which carries the code.
      socket.addEventListener("close", ({ code }) => {
        if (done) return;
        done = true;
        onClosed(code);
      });
      return {
        send(pcm) {
          const usable = pcm.byteLength - (pcm.byteLength % 2);
          for (let offset = 0; offset < usable; offset += frameBytes) {
            write(pcm.slice(offset, Math.min(offset + frameBytes, usable)));
          }
        },
        control(control) {
          write(JSON.stringify({ type: control }));
        },
        close() {
          if (done) return;
          // Tells a hang-up from a broken stream, which the server keeps waiting for.
          write(JSON.stringify({ type: "close" }));
          done = true;
          socket.close();
        },
      };
    },
  };
}

/** An event this client does not know is left out. */
function parse(data: unknown): VoiceCallEvent | undefined {
  if (data instanceof ArrayBuffer) return { type: "audio", pcm: data };
  const message = record(data);
  const text = typeof message.text === "string" ? message.text : "";
  // Left out by the server when it is zero.
  const pending = typeof message.pending_main === "number" ? message.pending_main : 0;
  const { type } = message;
  switch (type) {
    case "ready":
    case "speech.started":
    case "audio.done":
    case "canceled":
      return { type };
    case "transcript.partial":
    case "text.delta":
    case "approval.submitted":
    case "approval.not_submitted":
    case "approval.unconfirmed":
      return { type, text };
    case "transcript":
    case "text.done":
      return { type, text, pending };
    case "main.pending":
    case "main.settled":
    case "main.unavailable":
      return { type, pending };
    case "main.approval": {
      const approval = parseApproval(message.approval);
      return { type, text, ...(approval ? { approval } : {}) };
    }
    case "error":
      return { type, code: typeof message.code === "string" ? message.code : "" };
    default:
      return undefined;
  }
}

/** Without an identity or a choice there is nothing to answer, so there is no approval to show. */
function parseApproval(value: unknown): VoiceCallApproval | undefined {
  const raw = record(value);
  const id = string(raw.id);
  const runId = string(raw.runId);
  const threadId = string(raw.threadId);
  const form = record(raw.form);
  const options = (Array.isArray(form.options) ? form.options : []).flatMap(
    (entry): VoiceCallApprovalOption[] => {
      const option = record(entry);
      const optionId = string(option.optionId);
      return optionId ? [{ optionId, label: string(option.label) || optionId }] : [];
    },
  );
  if (!id || !runId || !threadId || !options.length) return undefined;
  return { id, runId, threadId, title: string(form.title), options };
}

function record(value: unknown): Record<string, unknown> {
  let parsed = value;
  if (typeof value === "string") {
    try {
      parsed = JSON.parse(value);
    } catch {
      return {};
    }
  }
  return typeof parsed === "object" && parsed !== null ? parsed as Record<string, unknown> : {};
}

function string(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}
