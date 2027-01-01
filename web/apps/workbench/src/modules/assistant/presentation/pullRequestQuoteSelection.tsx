import type { InboxNoteInput } from "@dokod/sdk";
import { InboxLinedIcon, QuoteIcon } from "@dokod/ui-system/icons/system-icons";
import { formatLocaleNumber, t } from "../../../i18n";
import { buildGitHubPullRequestUrl } from "../../../shared/chat/MarkdownPullRequestContext";
import type {
  AgentTranscriptSelectionAction,
  QuoteCommandSecondaryAction,
} from "../../../shared/chat/quoteSelection";
import type { MessageQuotePayload } from "../../agent/contract";
import {
  MESSAGE_QUOTE_MAX_TEXT,
  QUOTE_ORIGIN_MAX_LOCATION,
  messageQuoteLabel,
} from "../../agent/domain/messageQuoteMentions";

const MAX_INBOX_NOTE_TITLE_RUNES = 120;
const MAX_INBOX_NOTE_BODY_RUNES = 4000;
const MAX_INBOX_ASSET_LABEL_RUNES = 160;
const MAX_INBOX_ASSET_EXCERPT_RUNES = 600;
const PR_LABEL_LOCATION_SEPARATOR = " — ";

function trimUnicodeRunes(value: string, maxRunes: number, ellipsis = false): string {
  const chars = Array.from(value);
  if (chars.length <= maxRunes) return value;
  if (ellipsis && maxRunes > 1) {
    return `${chars.slice(0, maxRunes - 1).join("")}…`;
  }
  return chars.slice(0, maxRunes).join("");
}

function firstSingleLine(value: string): string {
  for (const line of value.split(/\r?\n/u)) {
    const cleaned = line.replace(/\s+/gu, " ").trim();
    if (cleaned) return cleaned;
  }
  return "";
}

export function formatPullRequestAssetLabel(
  pullRequest: Pick<QuotedPullRequest, "repository" | "number">,
  location?: string,
): string {
  const base = `${pullRequest.repository}#${pullRequest.number}`;
  const cleanLocation = location?.replace(/\p{Cc}+/gu, " ").trim() ?? "";
  if (!cleanLocation || cleanLocation === "Summary") {
    return trimUnicodeRunes(base, MAX_INBOX_ASSET_LABEL_RUNES);
  }
  const full = `${base}${PR_LABEL_LOCATION_SEPARATOR}${cleanLocation}`;
  if (Array.from(full).length <= MAX_INBOX_ASSET_LABEL_RUNES) {
    return full;
  }
  // Drop the commit SHA before giving up so long paths keep intact file + line coordinates.
  const withoutSha = cleanLocation.replace(/\s+at\s+[0-9a-f]{7,40}(?=,|$)/iu, "");
  const compact = `${base}${PR_LABEL_LOCATION_SEPARATOR}${withoutSha}`;
  if (Array.from(compact).length <= MAX_INBOX_ASSET_LABEL_RUNES) {
    return compact;
  }
  // Avoid emitting a truncated path or half line range; locate will fall back to excerpt matching.
  return trimUnicodeRunes(base, MAX_INBOX_ASSET_LABEL_RUNES);
}

export function parsePullRequestAssetLocation(
  label: string | undefined,
  repository: string,
  number: number,
): string | undefined {
  if (!label) return undefined;
  const prefix = `${repository}#${number}${PR_LABEL_LOCATION_SEPARATOR}`;
  if (!label.startsWith(prefix)) return undefined;
  const location = label.slice(prefix.length).trim();
  return location || undefined;
}

export interface PullRequestLineSpan {
  readonly start: number;
  readonly end: number;
}

export interface ParsedPullRequestLocateLocation {
  readonly filePath?: string;
  readonly headSha?: string;
  readonly oldSpans: readonly PullRequestLineSpan[];
  readonly newSpans: readonly PullRequestLineSpan[];
}

/** Parses `path at sha, L42-L45` / `path, old L10-L12, L15, new L12-L13` strings produced by `captureDiffFile`. */
export function parsePullRequestLocateLocation(
  location?: string,
): ParsedPullRequestLocateLocation | null {
  const trimmed = location?.trim();
  if (!trimmed || trimmed === "Summary") return null;

  const lineMatch = /,\s*((?:(?:old|new)\s+)?L\d+.*)$/u.exec(trimmed);
  const place = (lineMatch ? trimmed.slice(0, lineMatch.index) : trimmed).trim();
  const shaMatch = /\s+at\s+([0-9a-f]{7,40})$/iu.exec(place);
  const headSha = shaMatch?.[1]?.toLowerCase() || undefined;
  const filePath = (shaMatch ? place.slice(0, shaMatch.index) : place).trim() || undefined;

  const oldSpans: PullRequestLineSpan[] = [];
  const newSpans: PullRequestLineSpan[] = [];
  if (lineMatch?.[1]) {
    let side: "old" | "new" = "new";
    for (const rawPart of lineMatch[1].split(",")) {
      const part = rawPart.trim();
      if (!part) continue;
      const match = /^(?:(old|new)\s+)?L(\d+)(?:-L(\d+))?$/u.exec(part);
      if (!match?.[2]) continue;
      if (match[1] === "old") side = "old";
      else if (match[1] === "new") side = "new";
      const start = Number(match[2]);
      const end = match[3] ? Number(match[3]) : start;
      if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || end < start) continue;
      (side === "old" ? oldSpans : newSpans).push({ start, end });
    }
  }

  return filePath || oldSpans.length > 0 || newSpans.length > 0
    ? { filePath, headSha, oldSpans, newSpans }
    : null;
}

export function buildPullRequestInboxNote(
  pullRequest: QuotedPullRequest,
  captured: CapturedPullRequestQuote,
): InboxNoteInput | null {
  const body = captured.text.trim();
  if (!body || Array.from(body).length > MAX_INBOX_NOTE_BODY_RUNES) return null;
  const fallbackTitle = `${pullRequest.repository}#${pullRequest.number}`;
  const title = trimUnicodeRunes(
    firstSingleLine(captured.excerpt) || fallbackTitle,
    MAX_INBOX_NOTE_TITLE_RUNES,
    true,
  );
  const url = buildGitHubPullRequestUrl(pullRequest.repository, pullRequest.number, pullRequest.tab);
  return {
    title,
    body,
    assets: [
      {
        type: "external_link",
        url,
        label: formatPullRequestAssetLabel(pullRequest, captured.location),
        // Avoid trailing ellipsis so click-back locate matches exact diff/summary text.
        excerpt: trimUnicodeRunes(captured.excerpt.trim(), MAX_INBOX_ASSET_EXCERPT_RUNES, false),
      },
    ],
  };
}

const EXCLUDED_SELECTOR =
  "[data-agent-annotation-exclude], button, input, textarea, select, [role=button], [contenteditable], [hidden], [inert], [aria-hidden=true], .sr-only, script, style, template, noscript, svg";

const BLOCK_SELECTOR =
  "address, article, aside, blockquote, dd, div, dl, dt, figcaption, figure, footer, h1, h2, h3, h4, h5, h6, header, hr, li, main, nav, ol, p, pre, section, table, td, th, tr, ul";

/** The composer a quote goes to. */
export interface PullRequestQuoteTarget {
  /** Whether it can take a quote now; the toolbar stays away when it cannot. */
  canInsert(): boolean;
  insert(payload: MessageQuotePayload, options?: { readonly label?: string }): boolean;
}

export interface QuotedPullRequest {
  readonly repository: string;
  readonly number: number;
  /** The head commit the shown lines belong to. */
  readonly headSha: string;
  readonly tab: "summary" | "files";
}

export interface CapturedPullRequestQuote {
  readonly text: string;
  /** The selected text alone, for the chip. */
  readonly excerpt: string;
  /** Where in the pull request, in words the Agent reads. */
  readonly location: string;
}

function getRangeConstants(doc: Document): typeof Range {
  return doc.defaultView?.Range ?? Range;
}

function clampRangeToElement(containerEl: HTMLElement, range: Range): Range | null {
  const doc = containerEl.ownerDocument;
  const R = getRangeConstants(doc);
  const bounds = doc.createRange();
  bounds.selectNodeContents(containerEl);

  // START_TO_END compares range.end to bounds.start; END_TO_START compares range.start to bounds.end.
  if (
    range.compareBoundaryPoints(R.START_TO_END, bounds) <= 0 ||
    range.compareBoundaryPoints(R.END_TO_START, bounds) >= 0
  ) {
    return null;
  }

  const clamped = range.cloneRange();
  if (clamped.compareBoundaryPoints(R.START_TO_START, bounds) < 0) {
    clamped.setStart(bounds.startContainer, bounds.startOffset);
  }
  if (clamped.compareBoundaryPoints(R.END_TO_END, bounds) > 0) {
    clamped.setEnd(bounds.endContainer, bounds.endOffset);
  }
  return clamped.collapsed ? null : clamped;
}

function extractClampedText(
  containerEl: HTMLElement,
  range: Range,
  options: { readonly preserveBlocks: boolean },
): string {
  const clamped = clampRangeToElement(containerEl, range);
  if (!clamped) return "";

  const doc = containerEl.ownerDocument;
  const R = getRangeConstants(doc);
  const nodeRange = doc.createRange();
  const parts: string[] = [];
  let pendingSeparator = false;
  let hasOutput = false;

  const visit = (node: Node, inPre: boolean) => {
    if (node.nodeType === 3 /* Node.TEXT_NODE */) {
      const textNode = node as Text;
      if (!textNode.length) return;
      nodeRange.selectNodeContents(textNode);
      if (clamped.compareBoundaryPoints(R.START_TO_END, nodeRange) <= 0) return;
      if (clamped.compareBoundaryPoints(R.END_TO_START, nodeRange) >= 0) return;
      const start = clamped.startContainer === textNode ? clamped.startOffset : 0;
      const end = clamped.endContainer === textNode ? clamped.endOffset : textNode.length;
      if (end <= start) return;
      const slice = textNode.data.slice(start, end);
      if (!slice) return;
      if (options.preserveBlocks && !inPre && !/\S/u.test(slice)) {
        if (!hasOutput || pendingSeparator) return;
      }
      if (options.preserveBlocks && pendingSeparator && hasOutput) {
        parts.push("\n");
      }
      pendingSeparator = false;
      parts.push(slice);
      hasOutput = true;
      return;
    }

    if (node.nodeType !== 1 /* Node.ELEMENT_NODE */) return;
    const element = node as Element;
    if (element.matches(EXCLUDED_SELECTOR)) return;

    const nextInPre = inPre || element.tagName === "PRE";
    const isBlock = options.preserveBlocks && element.matches(BLOCK_SELECTOR);
    if (isBlock || (options.preserveBlocks && element.tagName === "BR")) {
      pendingSeparator = true;
    }
    for (const child of element.childNodes) {
      visit(child, nextInPre);
    }
    if (isBlock) {
      pendingSeparator = true;
    }
  };

  visit(containerEl, false);
  return parts.join("");
}

function parsePositiveInt(raw: string | undefined): number | undefined {
  if (!raw) return undefined;
  const parsed = Number(raw);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : undefined;
}

function dedentLines(lines: readonly string[]): string[] {
  if (lines.length === 1) return [lines[0]!.trim()];

  let commonPrefix: string | null = null;
  for (const line of lines) {
    if (!line.trim()) continue;
    const match = /^[ \t]*/u.exec(line);
    const indent = match ? match[0] : "";
    if (commonPrefix === null) {
      commonPrefix = indent;
    } else {
      let i = 0;
      const max = Math.min(commonPrefix.length, indent.length);
      while (i < max && commonPrefix[i] === indent[i]) i += 1;
      commonPrefix = commonPrefix.slice(0, i);
    }
    if (!commonPrefix) break;
  }

  const stripLen = commonPrefix?.length ?? 0;
  return lines.map((line) =>
    stripLen > 0 && line.startsWith(commonPrefix!) ? line.slice(stripLen) : line,
  );
}

function formatContiguousSpans(prefix: string, numbers: readonly number[]): string {
  const uniqueSorted = [...new Set(numbers)].sort((a, b) => a - b);
  if (uniqueSorted.length === 0) return "";
  const spans: string[] = [];
  let start = uniqueSorted[0]!;
  let end = start;
  for (let i = 1; i < uniqueSorted.length; i += 1) {
    const value = uniqueSorted[i]!;
    if (value === end + 1) {
      end = value;
    } else {
      spans.push(start === end ? `${prefix}${start}` : `${prefix}${start}-L${end}`);
      start = value;
      end = value;
    }
  }
  spans.push(start === end ? `${prefix}${start}` : `${prefix}${start}-L${end}`);
  return spans.join(", ");
}

interface CapturedDiffLine {
  readonly text: string;
  readonly hasSelectedText: boolean;
  readonly kind: string;
  readonly hunkIndex: number;
  readonly oldLine?: number;
  readonly newLine?: number;
}

function hasDiffDiscontinuity(prev: CapturedDiffLine, curr: CapturedDiffLine): boolean {
  if (curr.hunkIndex !== prev.hunkIndex) return true;
  if (
    prev.newLine !== undefined &&
    curr.newLine !== undefined &&
    curr.newLine > prev.newLine + 1
  ) {
    return true;
  }
  if (
    prev.oldLine !== undefined &&
    curr.oldLine !== undefined &&
    curr.oldLine > prev.oldLine + 1
  ) {
    return true;
  }
  return false;
}

function formatDiffLineRange(lines: readonly CapturedDiffLine[]): string | undefined {
  const oldLines: number[] = [];
  const newLines: number[] = [];
  let hasRemoved = false;
  let hasNonRemoved = false;

  for (const line of lines) {
    if (line.kind === "removed") {
      hasRemoved = true;
    } else {
      hasNonRemoved = true;
    }
    if (line.oldLine !== undefined) oldLines.push(line.oldLine);
    if (line.newLine !== undefined) newLines.push(line.newLine);
  }

  if (hasRemoved && !hasNonRemoved && oldLines.length > 0) {
    return formatContiguousSpans("old L", oldLines);
  }
  if (!hasRemoved && newLines.length > 0) {
    return formatContiguousSpans("L", newLines);
  }
  if (oldLines.length > 0 && newLines.length > 0) {
    return `${formatContiguousSpans("old L", oldLines)}, ${formatContiguousSpans("new L", newLines)}`;
  }
  if (newLines.length > 0) return formatContiguousSpans("L", newLines);
  if (oldLines.length > 0) return formatContiguousSpans("old L", oldLines);
  return undefined;
}

/** The selected lines of one file's diff; the changed ones keep their +/- once several lines are quoted. */
function captureDiffFile(diffEl: HTMLElement, range: Range, headSha: string): CapturedPullRequestQuote | null {
  if (!clampRangeToElement(diffEl, range)) return null;

  const entries = diffEl.querySelectorAll<HTMLElement>(
    ".dokod-inbox-pr-diff-meta, .dokod-inbox-pr-diff-line",
  );
  const matched: CapturedDiffLine[] = [];
  let hunkIndex = 0;

  for (const entryEl of entries) {
    if (entryEl.classList.contains("dokod-inbox-pr-diff-meta")) {
      // A note ("\ No newline at end of file") stands between lines that do adjoin.
      if (entryEl.dataset.kind === "hunk") hunkIndex += 1;
      continue;
    }
    if (!clampRangeToElement(entryEl, range)) continue;
    const codeEl = entryEl.querySelector<HTMLElement>(".dokod-inbox-pr-diff-code");
    if (!codeEl) continue;

    const text = extractClampedText(codeEl, range, { preserveBlocks: false });
    const hasSelectedText = text.length > 0;
    if (!hasSelectedText && (codeEl.textContent ?? "").length > 0) continue;

    matched.push({
      text,
      hasSelectedText,
      kind: entryEl.dataset.kind ?? "context",
      hunkIndex,
      oldLine: parsePositiveInt(entryEl.dataset.diffOldLine),
      newLine: parsePositiveInt(entryEl.dataset.diffNewLine),
    });
  }

  const first = matched.findIndex((line) => line.hasSelectedText);
  if (first < 0) return null;
  const lines = matched.slice(first, matched.findLastIndex((line) => line.hasSelectedText) + 1);
  const dedented = dedentLines(lines.map((line) => line.text));
  const excerpt = dedented.join("\n");
  if (!excerpt.trim()) return null;

  const marked = lines.length > 1 && lines.some((line) => line.kind !== "context");
  const text: string[] = [];
  lines.forEach((line, index) => {
    if (index > 0 && hasDiffDiscontinuity(lines[index - 1]!, line)) text.push("...");
    const marker = !marked ? "" : line.kind === "added" ? "+" : line.kind === "removed" ? "-" : " ";
    text.push(`${marker}${dedented[index]!}`);
  });

  const path = (diffEl.dataset.diffFilePath ?? "").replace(/\p{Cc}+/gu, " ").trim();
  const place = headSha ? `${path} at ${headSha.slice(0, 12)}` : path;
  const lineRange = formatDiffLineRange(lines);
  return {
    text: text.join("\n"),
    excerpt,
    location: (lineRange ? `${place}, ${lineRange}` : place).slice(0, QUOTE_ORIGIN_MAX_LOCATION),
  };
}

export function capturePullRequestQuote(
  panelRoot: HTMLElement,
  selectedRange: Range,
  pullRequest: Pick<QuotedPullRequest, "tab" | "headSha">,
): CapturedPullRequestQuote | null {
  if (selectedRange.collapsed) return null;
  const range = clampRangeToElement(panelRoot, selectedRange);
  if (!range) return null;

  if (pullRequest.tab === "files") {
    const files = [...panelRoot.querySelectorAll<HTMLElement>(".dokod-inbox-pr-unified-diff")]
      .map((diffEl) => captureDiffFile(diffEl, range, pullRequest.headSha))
      .filter((file) => file !== null);
    // Only code is quoted here, and a quote names one file.
    return files.length === 1 ? files[0]! : null;
  }

  const excerpt = extractClampedText(panelRoot, range, { preserveBlocks: true })
    .replace(/\r\n?/gu, "\n")
    .replace(/[ \t]+\n/gu, "\n")
    .replace(/\n{3,}/gu, "\n\n")
    .trim();
  return excerpt ? { text: excerpt, excerpt, location: "Summary" } : null;
}

export function createPullRequestQuoteSelectionAction({
  pullRequest,
  target,
  onSaveToInbox,
}: {
  readonly pullRequest: QuotedPullRequest;
  readonly target?: PullRequestQuoteTarget;
  readonly onSaveToInbox?: (captured: CapturedPullRequestQuote) => boolean | void;
}): AgentTranscriptSelectionAction {
  const { repository, number, tab } = pullRequest;
  return {
    id: "pull-request-quote",
    label: t("agent.conversation.quoteSelection.label"),
    icon: <QuoteIcon size={13} aria-hidden />,
    capture({ row, range }) {
      const canQuote = Boolean(target?.canInsert());
      const canSave = Boolean(onSaveToInbox);
      if (!canQuote && !canSave) return null;
      const captured = capturePullRequestQuote(row.closest<HTMLElement>("[data-pr-quote-root]") ?? row, range, pullRequest);
      if (!captured) return null;
      const anchor = range.startContainer;
      const isValid = () => anchor.isConnected;
      const inboxTooLong = Array.from(captured.text.trim()).length > MAX_INBOX_NOTE_BODY_RUNES;
      const secondaryActions: QuoteCommandSecondaryAction[] = canSave
        ? [
            {
              id: "save-to-inbox",
              label: t("agent.conversation.saveToInbox"),
              icon: <InboxLinedIcon size={13} aria-hidden />,
              ...(inboxTooLong
                ? {
                    disabled: true,
                    title: t("agent.conversation.saveToInboxTooLongTitle", {
                      max: formatLocaleNumber(MAX_INBOX_NOTE_BODY_RUNES),
                    }),
                  }
                : {
                    execute: () => onSaveToInbox?.(captured),
                  }),
            },
          ]
        : [];
      if (!canQuote) {
        return {
          hidePrimary: true,
          secondaryActions,
          isValid,
        };
      }
      if (captured.text.length > MESSAGE_QUOTE_MAX_TEXT) {
        return {
          label: t("agent.conversation.quoteSelection.tooLongLabel"),
          disabled: true,
          title: t("agent.conversation.quoteSelection.tooLongTitle", { max: formatLocaleNumber(MESSAGE_QUOTE_MAX_TEXT) }),
          ...(secondaryActions.length > 0 ? { secondaryActions } : {}),
          isValid,
        };
      }
      return {
        ...(secondaryActions.length > 0 ? { secondaryActions } : {}),
        isValid,
        execute: () =>
          target!.insert(
            {
              text: captured.text,
              scope: "excerpt",
              origin: {
                title: `${repository}#${number}`,
                location: captured.location,
                url: buildGitHubPullRequestUrl(repository, number, tab),
              },
            },
            { label: messageQuoteLabel(captured.excerpt) },
          ),
      };
    },
    // The panel embeds no pages.
    captureText: () => null,
  };
}
