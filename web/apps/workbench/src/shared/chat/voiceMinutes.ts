import type { ConversationMessage } from "@dokod/sdk";
import { conversationMessageText, isAssistantCommentary } from "./conversation.ts";
import { FENCE_RE, hasCrossBlockMarkdownSyntax } from "./markdownBlockSplit.ts";

/**
 * Minutes the assistant writes after a voice call. Nothing on the message says so, so three
 * things have to agree: the conversation is one with the assistant, no input of the same Run is
 * visible (the call transcript is a hidden input; a question the user typed is not), and the
 * reply opens with a heading that names a call summary. A miss renders as an ordinary reply.
 */
export interface VoiceMinutes {
  readonly title: string;
  /** Everything below the title, unchanged. */
  readonly body: string;
  /** Set for long minutes: what stays visible while folded, cut before a section heading. */
  readonly fold?: { readonly body: string; readonly hiddenSections: number };
}

// "Meeting minutes" alone never matches: the title has to name the call.
const TITLE_NAMES = [
  // zh-CN, zh-TW
  "(?:本次|此次)?(?:语音|電話|电话|語音)?(?:通话|通話)(?:会议|會議)?(?:纪要|紀要|总结|總結|小结|小結|摘要)",
  "(?:语音|語音)(?:会议|會議)(?:纪要|紀要)",
  // en
  "(?:voice |phone )?call (?:meeting )?(?:minutes|summary|notes|recap)",
  // ja
  "(?:音声|電話)?通話の?(?:議事録|まとめ|要約|サマリー|メモ)",
  // ko
  "(?:음성 ?|전화 ?)?통화 ?(?:요약|회의록|정리|메모)",
  // es
  "(?:resumen|acta|minuta|notas) de la llamada(?: de voz| telefónica)?",
  // pt-BR
  "(?:resumo|ata|notas) da (?:chamada|ligação)(?: de voz| telefônica)?",
  // fr
  "(?:compte[- ]rendu|résumé|notes) de l[’']appel(?: vocal| téléphonique)?",
  // it
  "(?:verbale|riepilogo|riassunto|resoconto|note) della chiamata(?: vocale| telefonica)?",
  // de
  "(?:(?:zusammenfassung|protokoll|notizen) (?:des|zum) (?:sprach|telefon)?anrufs?|(?:sprach|telefon)?anruf(?:s?protokoll|s?zusammenfassung|notizen))",
  // ru
  "(?:итоги|протокол|резюме|сводка|краткое содержание) (?:голосового |телефонного )?(?:звонка|разговора)",
  // tr
  "(?:sesli |telefon )?(?:arama|görüşme) (?:özeti|tutanağı|notları)",
];
// A date or topic may follow, set off by punctuation: "通话纪要（12 月 24 日）".
const TITLE_RE = new RegExp(`^(?:${TITLE_NAMES.join("|")})(?:\\s*[（(【\\[:：|｜—–-].*)?$`, "iu");
const HEADING_RE = /^ {0,3}(#{1,6})[ \t]+(.+?)(?:[ \t]+#+)?[ \t]*$/;
const BOLD_LINE_RE = /^ {0,3}(?:\*\*([^*]+)\*\*|__([^_]+)__)[ \t]*[:：]?[ \t]*$/;

/**
 * Ids of replies whose Run shows no input. Pages are cut by message count, so with older
 * history still unloaded the first Run may have its input there and is left out.
 */
export function voiceMinutesCandidateIds(
  messages: readonly ConversationMessage[],
  hasOlder: boolean,
): ReadonlySet<string> {
  const runsWithInput = new Set<string>();
  const firstRunId = hasOlder && messages.find((m) => m.runId)?.runId;
  if (firstRunId) runsWithInput.add(firstRunId);
  for (const m of messages) {
    if (m.role === "user" || m.input || m.notice?.input) runsWithInput.add(m.runId);
  }
  const ids = new Set<string>();
  for (const m of messages) {
    if (
      m.role === "assistant" &&
      m.kind === "text" &&
      m.runId &&
      !m.child &&
      !m.notice &&
      !isAssistantCommentary(m) &&
      !runsWithInput.has(m.runId)
    ) {
      ids.add(m.id);
    }
  }
  return ids;
}

/** Settled minutes among the candidates: true opens folded, false opens in full (its body was loaded on request). */
export function voiceMinutesFoldDefaults(
  messages: readonly (ConversationMessage & { bodyHydrated?: boolean })[],
  candidates: ReadonlySet<string>,
): ReadonlyMap<string, boolean> {
  const defaults = new Map<string, boolean>();
  if (candidates.size === 0) return defaults;
  for (const m of messages) {
    if (!candidates.has(m.id) || m.status === "running") continue;
    if (parseVoiceMinutes(conversationMessageText(m) ?? "")) defaults.set(m.id, !m.bodyHydrated);
  }
  return defaults;
}

export function parseVoiceMinutes(text: string): VoiceMinutes | undefined {
  const source = text.trimStart().replace(/\r\n?/g, "\n");
  const end = source.indexOf("\n");
  // Until the line break arrives, a streamed title may still grow.
  if (end < 0) return undefined;
  const line = source.slice(0, end).trimEnd();
  const bold = BOLD_LINE_RE.exec(line);
  const title = (HEADING_RE.exec(line)?.[2] ?? bold?.[1] ?? bold?.[2])
    ?.replace(/\*\*(.+?)\*\*/g, "$1")
    // Underscores inside a word are part of a name, not emphasis.
    .replace(/(^|[^\p{L}\p{N}_])__(.+?)__(?![\p{L}\p{N}_])/gu, "$1$2")
    .replace(/^\p{Extended_Pictographic}\uFE0F?\s*/u, "")
    .trim();
  if (!title || !TITLE_RE.test(title)) return undefined;
  const body = source.slice(end + 1).replace(/^\s*(?:(?:-{3,}|\*{3,})[ \t]*(?:\n|$))?\s*/, "");
  return { title, body, fold: foldAtSection(body) };
}

const COLUMNS_PER_LINE = 64;
const LONG_MINUTES_LINES = 14;
const MIN_HIDDEN_LINES = 6;
/** With a longer opening section, folding by height hides more than folding by section. */
const MAX_FOLDED_LINES = 24;
const WIDE_CHARACTER_RE = /[\u1100-\u115F\u2E80-\uA4CF\uAC00-\uD7A3\uF900-\uFAFF\uFE30-\uFE4F\uFF00-\uFF60]/g;

function estimateLines(text: string): number {
  let lines = 0;
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    const columns = line.length + (line.match(WIDE_CHARACTER_RE)?.length ?? 0);
    lines += Math.ceil(columns / COLUMNS_PER_LINE);
  }
  return lines;
}

function foldAtSection(body: string): VoiceMinutes["fold"] {
  // A reference in the first section may be defined in a later one.
  if (hasCrossBlockMarkdownSyntax(body)) return undefined;
  const starts = sectionStarts(body);
  if (starts.length < 2) return undefined;
  const visible = body.slice(0, starts[1]);
  const visibleLines = estimateLines(visible);
  const hiddenLines = estimateLines(body.slice(starts[1]));
  if (
    visibleLines > MAX_FOLDED_LINES ||
    hiddenLines < MIN_HIDDEN_LINES ||
    visibleLines + hiddenLines < LONG_MINUTES_LINES
  ) {
    return undefined;
  }
  return { body: visible.trimEnd(), hiddenSections: starts.length - 1 };
}

/** Offsets of the outermost headings, or of the bold label lines when there are no headings. */
function sectionStarts(body: string): number[] {
  const headings: { readonly level: number; readonly offset: number }[] = [];
  const labels: number[] = [];
  let fence = "";
  let offset = 0;
  for (const line of body.split("\n")) {
    const opening = FENCE_RE.exec(line);
    const marker = opening?.[1];
    const rest = opening ? line.slice(opening[0].length) : "";
    if (fence) {
      if (marker && marker[0] === fence[0] && marker.length >= fence.length && !rest.trim()) fence = "";
    } else if (marker && (marker[0] !== "`" || !rest.includes("`"))) {
      fence = marker;
    } else {
      const heading = HEADING_RE.exec(line);
      if (heading) headings.push({ level: heading[1]!.length, offset });
      else if (BOLD_LINE_RE.test(line)) labels.push(offset);
    }
    offset += line.length + 1;
  }
  if (headings.length === 0) return labels;
  const outermost = Math.min(...headings.map((heading) => heading.level));
  return headings.filter((heading) => heading.level === outermost).map((heading) => heading.offset);
}
