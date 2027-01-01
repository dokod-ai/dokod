import type { Item } from "@dokod/sdk";
import type { AssistantWorkActivity } from "./states";

export type FlowToolKind =
  | "" | "plan" | "paint" | "search" | "read" | "edit" | "code"
  | "photo" | "video" | "audio" | "data" | "sort" | "save"
  | "dispatch" | "auto" | "inbox";

/** The avatar needs no user text, command arguments, filenames or tool output. */
export interface FlowSignal {
  readonly thread: string;
  readonly run: string;
  readonly latest: string;
  readonly phase: string;
  readonly syncRevision?: number;
  readonly ready: boolean;
  readonly tool: AssistantWorkActivity;
  readonly toolKind: FlowToolKind;
  readonly runningCount: number;
  readonly waitingCount: number;
  readonly input: boolean;
  readonly attachments: number;
  readonly draftAttachments: number;
  readonly retry: number;
  readonly pending: boolean;
  readonly submitting?: boolean;
  readonly waiting: boolean;
  readonly stopping: boolean;
  readonly failed: boolean;
  readonly canceled: boolean;
  /** A new visible reply on the current thread. A background task settling alone is insufficient. */
  readonly delivered: string;
  readonly hasPlan: boolean;
}

const toolKinds = new Map<string, FlowToolKind>([
  ["update_plan", "plan"], ["todowrite", "plan"],
  ["imagegen", "paint"], ["generate_image", "paint"], ["image_generation", "paint"],
  ["tool_search", "search"], ["thread_search", "search"], ["web_search", "search"],
  ["websearch", "search"], ["grep", "search"], ["glob", "search"],
  ["read", "read"], ["read_file", "read"], ["thread_read", "read"], ["drive_read", "read"],
  ["webfetch", "read"], ["web_fetch", "read"],
  ["edit", "edit"], ["write", "edit"], ["apply_patch", "edit"],
  ["bash", "code"], ["shell", "code"], ["exec_command", "code"], ["command", "code"],
  ["view_image", "photo"], ["open_image", "photo"], ["browser_page_screenshot", "photo"],
  ["view_video", "video"], ["generate_video", "video"], ["browser_page_record", "video"],
  ["generate_audio", "audio"], ["play_audio", "audio"], ["transcribe_audio", "audio"],
  ["query_data", "data"], ["execute_sql", "data"], ["query_database", "data"],
  ["drive_organize", "sort"], ["thread_organize", "sort"], ["drive_write", "save"],
  ["save_file", "save"], ["task", "dispatch"], ["agent", "dispatch"],
  ["thread_create", "dispatch"], ["thread_send", "dispatch"], ["subtask_create", "dispatch"],
  ["subtask_send", "dispatch"], ["spawn_agent", "dispatch"],
]);

function readKind(path?: string): FlowToolKind {
  if (/\.(avif|gif|heic|jpe?g|png|webp|tiff?)$/i.test(path ?? "")) return "photo";
  if (/\.(m4v|mkv|mov|mp4|webm)$/i.test(path ?? "")) return "video";
  if (/\.(aac|flac|m4a|mp3|ogg|wav)$/i.test(path ?? "")) return "audio";
  if (/\.(csv|tsv|parquet|xlsx?)$/i.test(path ?? "")) return "data";
  return "read";
}

/** Use structured item types first. Unknown tools retain the ordinary work pose. */
export function flowToolKind(item: Item, toolName?: string): FlowToolKind {
  if (item.todoList) return "plan";
  if (item.imageGeneration) return "paint";
  if (item.fileSearch || item.webSearch) return "search";
  if (item.fileRead) return readKind(item.fileRead.path);
  if (item.webFetch) return "read";
  if (item.fileChange) return "edit";
  if (item.commandExecution) return "code";
  if (item.subagentCall) return "dispatch";
  const name = (toolName ?? item.otherTool?.name ?? "").toLowerCase().split("__").at(-1)?.replaceAll("-", "_") ?? "";
  if (name.startsWith("automation_")) return "auto";
  if (name.startsWith("inbox_")) return "inbox";
  return toolKinds.get(name) ?? "";
}
