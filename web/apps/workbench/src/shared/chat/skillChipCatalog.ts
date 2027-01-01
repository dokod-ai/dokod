import {
  BUILTIN_DEV_SKILL_DESCRIPTION_KEYS,
  OFFICIAL_SKILL_SHOWCASE_SPECS,
} from "./promptSlashCommands";
import type { BuiltinSkillIconId, PromptSlashCommand } from "./promptTypes";
import { accountSkillLabel } from "./workflowSkill";

export interface KnownSkillChipEntry {
  readonly slug: string;
  readonly label?: string;
  readonly titleKey?: string;
  readonly icon?: BuiltinSkillIconId;
  readonly kind: "builtin-skill" | "skill";
}

export interface ResolvedSkillChip {
  readonly slug: string;
  readonly label: string;
  readonly icon?: BuiltinSkillIconId;
  readonly kind: "builtin-skill" | "skill";
}

export type SkillChipResolver = (slug: string) => ResolvedSkillChip | null;

export interface SkillTokenMatch {
  readonly index: number;
  readonly end: number;
  readonly prefix: "/" | "$";
  readonly slug: string;
  readonly skill: ResolvedSkillChip;
}

export interface SyncAccountSkillInput {
  readonly dir: string;
  readonly name?: string | null;
  readonly enabled?: boolean;
}

export interface SyncBuiltinSkillInput {
  readonly key: string;
  readonly name?: string | null;
}

const STATIC_BUILTIN_SKILLS = new Map<string, KnownSkillChipEntry>();

for (const spec of OFFICIAL_SKILL_SHOWCASE_SPECS) {
  const slugs = new Set<string>([...spec.candidateSlugs, spec.fallbackSlug]);
  for (const rawSlug of slugs) {
    const slug = rawSlug.trim();
    if (!slug) continue;
    const key = slug.toLocaleLowerCase();
    if (!STATIC_BUILTIN_SKILLS.has(key)) {
      STATIC_BUILTIN_SKILLS.set(key, {
        slug,
        titleKey: spec.titleKey,
        icon: spec.icon,
        kind: "builtin-skill",
      });
    }
  }
}

for (const rawSlug of Object.keys(BUILTIN_DEV_SKILL_DESCRIPTION_KEYS)) {
  const slug = rawSlug.trim();
  const key = slug.toLocaleLowerCase();
  if (slug && !STATIC_BUILTIN_SKILLS.has(key)) {
    STATIC_BUILTIN_SKILLS.set(key, {
      slug,
      kind: "builtin-skill",
    });
  }
}

let dynamicSkills = new Map<string, KnownSkillChipEntry>();
let dynamicSignature = "";
let catalogVersion = 0;
const listeners = new Set<() => void>();

function notifyCatalogListeners(): void {
  catalogVersion += 1;
  for (const listener of listeners) {
    listener();
  }
}

export function subscribeSkillChipCatalog(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getSkillChipCatalogVersion(): number {
  return catalogVersion;
}

/**
 * Synchronizes account-level custom Skills and dynamically discovered backend
 * built-in Skills into the shared chip lookup catalog used by both the composer
 * and rendered conversation messages.
 */
export function syncAccountSkillChipCatalog(input: {
  readonly skills?: readonly SyncAccountSkillInput[];
  readonly builtinSkills?: readonly SyncBuiltinSkillInput[];
}): void {
  const next = new Map<string, KnownSkillChipEntry>();

  for (const builtin of input.builtinSkills ?? []) {
    const slug = builtin.key.trim();
    if (!slug) continue;
    const key = slug.toLocaleLowerCase();
    const staticEntry = STATIC_BUILTIN_SKILLS.get(key);
    const label = builtin.name?.trim() || undefined;
    next.set(key, {
      slug,
      label: label && label !== slug ? label : staticEntry?.label,
      titleKey: staticEntry?.titleKey,
      icon: staticEntry?.icon,
      kind: "builtin-skill",
    });
  }

  for (const skill of input.skills ?? []) {
    const slug = skill.dir.trim();
    if (!slug) continue;
    const key = slug.toLocaleLowerCase();
    const label = accountSkillLabel(skill);
    next.set(key, {
      slug,
      label,
      kind: "skill",
    });
  }

  const signature = Array.from(next.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(
      ([key, entry]) =>
        `${key}\0${entry.slug}\0${entry.label ?? ""}\0${entry.titleKey ?? ""}\0${entry.icon ?? ""}\0${entry.kind}`,
    )
    .join("\n");

  if (signature === dynamicSignature) return;
  dynamicSkills = next;
  dynamicSignature = signature;
  notifyCatalogListeners();
}

export function resetAccountSkillChipCatalog(): void {
  if (dynamicSkills.size === 0 && dynamicSignature === "") return;
  dynamicSkills = new Map();
  dynamicSignature = "";
  notifyCatalogListeners();
}

function translateTitleKey(
  titleKey: string | undefined,
  translate?: (key: string) => string,
): string {
  if (!titleKey || !translate) return "";
  const translated = translate(titleKey).trim();
  if (!translated || translated === titleKey) return "";
  return translated;
}

function finalizeEntry(
  entry: KnownSkillChipEntry,
  translate?: (key: string) => string,
): ResolvedSkillChip {
  const localizedTitle = translateTitleKey(entry.titleKey, translate);
  const label = localizedTitle || entry.label?.trim() || entry.slug;
  return {
    slug: entry.slug,
    label,
    ...(entry.icon ? { icon: entry.icon } : {}),
    kind: entry.kind,
  };
}

/**
 * Builds a lookup map from a composer's active `PromptSlashCommand[]` list
 * (keeping only built-in and custom skills, ignoring native commands/prompts).
 */
export function buildSkillCommandLookup(
  commands?: readonly PromptSlashCommand[],
): ReadonlyMap<string, KnownSkillChipEntry> | undefined {
  if (!commands || commands.length === 0) return undefined;
  const map = new Map<string, KnownSkillChipEntry>();
  for (const command of commands) {
    if (
      command.kind !== "builtin-skill" &&
      command.kind !== "skill" &&
      command.kind !== "workflow"
    ) {
      continue;
    }
    const slug = command.name.trim();
    if (!slug) continue;
    const key = slug.toLocaleLowerCase();
    if (map.has(key)) continue;
    const staticEntry = STATIC_BUILTIN_SKILLS.get(key);
    map.set(key, {
      slug,
      label: command.label?.trim() || undefined,
      titleKey: staticEntry?.titleKey,
      icon: command.icon ?? staticEntry?.icon,
      kind: command.kind === "builtin-skill" ? "builtin-skill" : "skill",
    });
  }
  return map.size > 0 ? map : undefined;
}

export function resolveKnownSkill(
  rawSlug: string,
  options?: {
    readonly translate?: (key: string) => string;
    readonly extraSkills?: ReadonlyMap<string, KnownSkillChipEntry>;
  },
): ResolvedSkillChip | null {
  const slug = rawSlug.trim();
  if (!slug) return null;
  const key = slug.toLocaleLowerCase();

  const extra = options?.extraSkills?.get(key);
  if (extra) {
    return finalizeEntry(extra, options?.translate);
  }

  const dynamic = dynamicSkills.get(key);
  const staticEntry = STATIC_BUILTIN_SKILLS.get(key);

  if (dynamic && staticEntry) {
    return finalizeEntry(
      {
        slug: dynamic.slug || staticEntry.slug,
        label: dynamic.label ?? staticEntry.label,
        titleKey: staticEntry.titleKey ?? dynamic.titleKey,
        icon: staticEntry.icon ?? dynamic.icon,
        kind: dynamic.kind,
      },
      options?.translate,
    );
  }

  if (staticEntry) {
    return finalizeEntry(staticEntry, options?.translate);
  }

  if (dynamic) {
    return finalizeEntry(dynamic, options?.translate);
  }

  return null;
}

export function createSkillChipResolver(options?: {
  readonly translate?: (key: string) => string;
  readonly commands?: readonly PromptSlashCommand[];
}): SkillChipResolver {
  const extraSkills = buildSkillCommandLookup(options?.commands);
  const translate = options?.translate;
  return (slug: string) => resolveKnownSkill(slug, { translate, extraSkills });
}

const SKILL_PREFIX_BOUNDARY_RE = /[\s(\[{（【「『"'\ufffc]/u;
const SKILL_SLUG_CHAR_RE = /^[A-Za-z0-9_-]$/;
const SKILL_FOLLOWING_DISALLOWED_RE = /^[A-Za-z0-9_/\\-]/;

export function isSkillTokenPrecedingChar(ch: string): boolean {
  return SKILL_PREFIX_BOUNDARY_RE.test(ch);
}

export function isSkillSlugChar(ch: string): boolean {
  return SKILL_SLUG_CHAR_RE.test(ch);
}

export function isSkillTokenFollowingTextAllowed(nextText: string): boolean {
  return isAllowedFollowingBoundary(nextText, 0);
}

/**
 * Validates that an optional `rawText` stored on an auto-upgraded skill chip
 * matches the canonical `<prefix><slug>` token with at most ASCII letter case
 * differences. Any mismatched, prefixed, or tampered value returns `null`.
 */
export function normalizeSkillRawText(
  rawText: unknown,
  prefix: unknown,
  slug: unknown,
): string | null {
  if (typeof rawText !== "string" || rawText.length === 0) return null;
  const normalizedSlug = typeof slug === "string" ? slug.trim() : "";
  if (!normalizedSlug) return null;
  const normalizedPrefix = prefix === "$" ? "$" : "/";
  const canonical = `${normalizedPrefix}${normalizedSlug}`;
  if (rawText.length !== canonical.length || rawText[0] !== normalizedPrefix) {
    return null;
  }
  for (let i = 1; i < canonical.length; i += 1) {
    const a = rawText.charCodeAt(i);
    const b = canonical.charCodeAt(i);
    if (a === b) continue;
    const aLower = a >= 65 && a <= 90 ? a + 32 : a;
    const bLower = b >= 65 && b <= 90 ? b + 32 : b;
    if (aLower !== bLower || aLower < 97 || aLower > 122) {
      return null;
    }
  }
  return rawText;
}

function isAllowedPrecedingBoundary(
  text: string,
  index: number,
  allowStartBoundary: boolean,
): boolean {
  if (index === 0) return allowStartBoundary;
  const prev = text[index - 1];
  return prev !== undefined && SKILL_PREFIX_BOUNDARY_RE.test(prev);
}

function isAllowedFollowingBoundary(text: string, end: number): boolean {
  if (end >= text.length) return true;
  const next = text[end]!;
  if (next === "/" || next === "\\" || SKILL_FOLLOWING_DISALLOWED_RE.test(next)) {
    return false;
  }
  // Reject file-like extensions such as `/dokod-inline-html.md` while keeping
  // sentence-ending periods (`use /dokod-inline-html.`).
  if (next === "." && end + 1 < text.length && /[A-Za-z0-9_-]/.test(text[end + 1]!)) {
    return false;
  }
  return true;
}

/**
 * Attempts to match a known `/<skill-slug>` or `$<skill-slug>` token starting
 * exactly at `index` in `text`. Enforces strict start/space/bracket preceding
 * boundaries and rejects URL/path continuations (e.g. `/foo/bar`, `/foo.md`).
 */
export function matchKnownSkillTokenAt(
  text: string,
  index: number,
  resolveSkill: SkillChipResolver = resolveKnownSkill,
  options?: { readonly allowStartBoundary?: boolean },
): SkillTokenMatch | null {
  const prefix = text[index];
  if (prefix !== "/" && prefix !== "$") return null;
  if (!isAllowedPrecedingBoundary(text, index, options?.allowStartBoundary ?? true)) {
    return null;
  }

  let end = index + 1;
  while (end < text.length && SKILL_SLUG_CHAR_RE.test(text[end]!)) {
    end += 1;
  }
  if (end === index + 1) return null;
  if (!isAllowedFollowingBoundary(text, end)) return null;

  const slug = text.slice(index + 1, end);
  const skill = resolveSkill(slug);
  if (!skill) return null;

  return {
    index,
    end,
    prefix,
    slug: skill.slug,
    skill,
  };
}

/**
 * Finds all non-overlapping known skill tokens (`/<slug>` or `$<slug>`) in a
 * plain text segment (does not parse Markdown code spans; callers should skip
 * code blocks/inline code before calling).
 */
export function findKnownSkillTokens(
  text: string,
  resolveSkill: SkillChipResolver = resolveKnownSkill,
  options?: { readonly allowStartBoundary?: boolean },
): SkillTokenMatch[] {
  if (!text || (!text.includes("/") && !text.includes("$"))) return [];
  const matches: SkillTokenMatch[] = [];
  const allowStart = options?.allowStartBoundary ?? true;
  let pos = 0;
  while (pos < text.length) {
    const ch = text[pos];
    if (ch === "/" || ch === "$") {
      const hit = matchKnownSkillTokenAt(text, pos, resolveSkill, {
        allowStartBoundary: allowStart,
      });
      if (hit) {
        matches.push(hit);
        pos = hit.end;
        continue;
      }
    }
    pos += 1;
  }
  return matches;
}

/**
 * Fast predicate reporting whether `text` contains at least one known skill
 * token outside inline/fenced code spans.
 */
export function hasKnownSkillToken(
  text: string,
  resolveSkill: SkillChipResolver = resolveKnownSkill,
): boolean {
  if (!text || (!text.includes("/") && !text.includes("$"))) return false;
  let pos = 0;
  while (pos < text.length) {
    const ch = text[pos]!;
    if (ch === "`") {
      let runEnd = pos + 1;
      while (runEnd < text.length && text[runEnd] === "`") runEnd += 1;
      const runLen = runEnd - pos;
      const fence = "`".repeat(runLen);
      const closeIdx = text.indexOf(fence, runEnd);
      pos = closeIdx >= 0 ? closeIdx + runLen : runEnd;
      continue;
    }
    if (ch === "/" || ch === "$") {
      if (matchKnownSkillTokenAt(text, pos, resolveSkill)) {
        return true;
      }
    }
    pos += 1;
  }
  return false;
}
