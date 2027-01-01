import { useEffect, useLayoutEffect, useRef } from "react";
import {
  DEFAULT_DOCUMENT_TITLE,
  getWorkbenchFallbackTitle,
  registerDocumentTitleFallbackWriter,
  type DokodLocale,
} from "../i18n/locale";
import { usePaneVisibility } from "../shared/useVisibleSnapshot";
import { stripWorkbenchPrefix } from "../shared/workbenchBase";
import { readWorkbenchLocation } from "./workbench-location";

export const DOCUMENT_TITLE_BRAND = "dokod";
export const DOCUMENT_TITLE_SEPARATOR = " - ";
export const DEFAULT_DOCUMENT_TITLE_FALLBACK = DEFAULT_DOCUMENT_TITLE;
export const DEFAULT_ENTITY_TITLE_MAX_LENGTH = 50;

const useIsomorphicLayoutEffect =
  typeof window !== "undefined" ? useLayoutEffect : useEffect;

/**
 * Collapses whitespace/newlines into single spaces and truncates overly long
 * entity titles using Unicode code points so surrogate pairs are never split.
 */
export function normalizeDocumentTitleSegment(
  raw: string | null | undefined,
  maxLength: number = DEFAULT_ENTITY_TITLE_MAX_LENGTH,
): string {
  if (!raw) return "";
  const collapsed = raw.replace(/\s+/g, " ").trim();
  if (!collapsed) return "";
  if (maxLength <= 0) return collapsed;
  const chars = Array.from(collapsed);
  if (chars.length <= maxLength) return collapsed;
  if (maxLength === 1) return "…";
  const sliced = chars
    .slice(0, maxLength - 1)
    .join("")
    .trimEnd();
  return `${sliced}…`;
}

export interface FormatDocumentTitleOptions {
  readonly brand?: string;
  readonly fallback?: string;
  readonly maxSegmentLength?: number;
}

/**
 * Formats a browser tab title using `-` separators per ui-system rules
 * (no middle dot U+00B7) with brand suffix `<segment> - dokod`.
 */
export function formatDocumentTitle(
  segments: readonly (string | null | undefined)[],
  options: FormatDocumentTitleOptions = {},
): string {
  const brand = normalizeDocumentTitleSegment(
    options.brand ?? DOCUMENT_TITLE_BRAND,
    0,
  );
  const fallback =
    normalizeDocumentTitleSegment(options.fallback, 0) ||
    DEFAULT_DOCUMENT_TITLE_FALLBACK;
  const maxSegmentLength =
    options.maxSegmentLength ?? DEFAULT_ENTITY_TITLE_MAX_LENGTH;

  const cleaned: string[] = [];
  for (const raw of segments) {
    const seg = normalizeDocumentTitleSegment(raw, maxSegmentLength);
    if (!seg) continue;
    if (cleaned.length > 0 && cleaned[cleaned.length - 1] === seg) continue;
    cleaned.push(seg);
  }

  if (cleaned.length === 0) return fallback;
  if (!brand) return cleaned.join(DOCUMENT_TITLE_SEPARATOR);

  const last = cleaned[cleaned.length - 1]!;
  if (last.toLowerCase() === brand.toLowerCase()) {
    return cleaned.join(DOCUMENT_TITLE_SEPARATOR);
  }
  return [...cleaned, brand].join(DOCUMENT_TITLE_SEPARATOR);
}

export interface FormatEntityDocumentTitleOptions {
  readonly brand?: string;
  readonly maxEntityLength?: number;
}

/**
 * Formats an active dynamic entity title (e.g. Workspace, Automation, Drive
 * folder, Cloud Computer, or Thread). Returns `null` when the entity title is
 * empty so callers fall back cleanly to the route-level title.
 */
export function formatEntityDocumentTitle(
  entityTitle: string | null | undefined,
  sectionTitle?: string | null,
  options: FormatEntityDocumentTitleOptions = {},
): string | null {
  const entity = normalizeDocumentTitleSegment(
    entityTitle,
    options.maxEntityLength ?? DEFAULT_ENTITY_TITLE_MAX_LENGTH,
  );
  if (!entity) return null;
  const section = normalizeDocumentTitleSegment(sectionTitle, 0);
  return formatDocumentTitle(section ? [entity, section] : [entity], {
    brand: options.brand,
    maxSegmentLength: 0,
  });
}

export interface DocumentTitleCoordinator {
  setFallbackTitle(title: string | null | undefined): void;
  setRouteTitle(token: symbol, title: string | null | undefined): void;
  clearRouteTitle(token: symbol): void;
  setEntityTitle(token: symbol, title: string | null | undefined): void;
  clearEntityTitle(token: symbol): void;
  setAttentionPrefix(prefix: string | null | undefined): void;
  getBaseTitle(): string;
  getEffectiveTitle(): string;
  sync(): string;
  reset(): void;
}

function lastNonEmptyValue(map: ReadonlyMap<symbol, string>): string {
  let latest = "";
  for (const value of map.values()) {
    if (value) latest = value;
  }
  return latest;
}

/**
 * Single writer for `document.title`, composing:
 * `attentionPrefix + (entityTitle || routeTitle || fallbackTitle)`.
 */
export function createDocumentTitleCoordinator(
  target?: Document | null | (() => Document | null),
): DocumentTitleCoordinator {
  const resolveDoc: () => Document | null =
    typeof target === "function"
      ? target
      : target !== undefined
        ? () => target
        : () => (typeof document !== "undefined" ? document : null);

  let fallbackTitle = DEFAULT_DOCUMENT_TITLE_FALLBACK;
  let attentionPrefix = "";
  const routeEntries = new Map<symbol, string>();
  const entityEntries = new Map<symbol, string>();

  const getBaseTitle = (): string =>
    lastNonEmptyValue(entityEntries) ||
    lastNonEmptyValue(routeEntries) ||
    fallbackTitle ||
    DEFAULT_DOCUMENT_TITLE_FALLBACK;

  const getEffectiveTitle = (): string => {
    const base = getBaseTitle();
    return attentionPrefix ? `${attentionPrefix} ${base}` : base;
  };

  const sync = (): string => {
    const effective = getEffectiveTitle();
    const doc = resolveDoc();
    if (doc && doc.title !== effective) {
      doc.title = effective;
    }
    return effective;
  };

  const setEntry = (
    map: Map<symbol, string>,
    token: symbol,
    raw: string | null | undefined,
  ): void => {
    const next = normalizeDocumentTitleSegment(raw, 0);
    if (!next) {
      if (map.delete(token)) sync();
      return;
    }
    const prev = map.get(token);
    if (prev === next) {
      // Ensure the document stays in sync even if an external script changed it.
      sync();
      return;
    }
    map.delete(token);
    map.set(token, next);
    sync();
  };

  return {
    setFallbackTitle(raw) {
      const next =
        normalizeDocumentTitleSegment(raw, 0) || DEFAULT_DOCUMENT_TITLE_FALLBACK;
      if (fallbackTitle === next) {
        sync();
        return;
      }
      fallbackTitle = next;
      sync();
    },
    setRouteTitle(token, raw) {
      setEntry(routeEntries, token, raw);
    },
    clearRouteTitle(token) {
      if (routeEntries.delete(token)) sync();
    },
    setEntityTitle(token, raw) {
      setEntry(entityEntries, token, raw);
    },
    clearEntityTitle(token) {
      if (entityEntries.delete(token)) sync();
    },
    setAttentionPrefix(raw) {
      const next = normalizeDocumentTitleSegment(raw, 0);
      if (attentionPrefix === next) return;
      attentionPrefix = next;
      sync();
    },
    getBaseTitle,
    getEffectiveTitle,
    sync,
    reset() {
      fallbackTitle = DEFAULT_DOCUMENT_TITLE_FALLBACK;
      attentionPrefix = "";
      routeEntries.clear();
      entityEntries.clear();
      sync();
    },
  };
}

export const documentTitleCoordinator: DocumentTitleCoordinator =
  createDocumentTitleCoordinator();

registerDocumentTitleFallbackWriter((title) => {
  documentTitleCoordinator.setFallbackTitle(title);
});

export function setDocumentTitleAttentionPrefix(
  prefix: string | null | undefined,
): void {
  documentTitleCoordinator.setAttentionPrefix(prefix);
}

/**
 * Resolves the synchronous route-level browser tab title for any `/workbench/*`
 * URL using only core-bundle i18n keys so switching tabs never waits on lazy
 * chunks or async entity fetches.
 */
export function resolveWorkbenchRouteDocumentTitle(
  pathname: string,
  search: string,
  locale: DokodLocale,
  translate: (key: string) => string,
): string {
  const fallback = getWorkbenchFallbackTitle(locale);
  const route = readWorkbenchLocation(pathname, search);
  if (!route) return fallback;

  if (route.surface === "computers" || route.surface === "workspaces") {
    return formatDocumentTitle([translate("agent.navigation.labels.unifiedAgentComputers")], {
      fallback,
    });
  }

  switch (route.surface) {
    case "home":
      return route.assistantSettings
        ? formatDocumentTitle([translate("common.quickEntries.assistantSettings")], {
            fallback,
          })
        : fallback;
    case "automations":
      return formatDocumentTitle([translate("agent.navigation.labels.automations")], {
        fallback,
      });
    case "usage":
      return formatDocumentTitle([translate("common.nav.usage")], { fallback });
    case "assets": {
      const normalized = stripWorkbenchPrefix(pathname);
      const isTrash =
        normalized === "/drive/trash" ||
        normalized.startsWith("/drive/trash/");
      return formatDocumentTitle(
        isTrash
          ? [
              translate("common.documentTitle.driveTrash"),
              translate("agent.navigation.labels.assets"),
            ]
          : [translate("agent.navigation.labels.assets")],
        { fallback },
      );
    }
    case "channels":
      return formatDocumentTitle([translate("agent.navigation.labels.channels")], {
        fallback,
      });
    case "connectors":
      return formatDocumentTitle(
        route.extensionsTab === "skills"
          ? [
              translate("common.documentTitle.skills"),
              translate("agent.navigation.labels.connectors"),
            ]
          : [translate("agent.navigation.labels.connectors")],
        { fallback },
      );
  }
}

/**
 * Registers the active route-level fallback title (e.g. `Workspaces - dokod`).
 * Updates synchronously before browser paint via layout effect.
 */
export function useRouteDocumentTitle(
  title: string | null | undefined,
  coordinator: DocumentTitleCoordinator = documentTitleCoordinator,
): void {
  const tokenRef = useRef<symbol | null>(null);
  if (!tokenRef.current) {
    tokenRef.current = Symbol("route-document-title");
  }
  const token = tokenRef.current;

  useIsomorphicLayoutEffect(() => {
    coordinator.setRouteTitle(token, title);
  }, [coordinator, token, title]);

  useIsomorphicLayoutEffect(
    () => () => {
      coordinator.clearRouteTitle(token);
    },
    [coordinator, token],
  );
}

/**
 * Registers an entity-level title override for a KeepAlive workbench surface.
 * Active only while the enclosing `PaneVisibilityProvider` reports `visible === true`,
 * preventing hidden background surfaces from clobbering the active tab's title.
 */
export function useSurfaceDocumentTitle(
  title: string | null | undefined,
  coordinator: DocumentTitleCoordinator = documentTitleCoordinator,
): void {
  const visible = usePaneVisibility();
  const tokenRef = useRef<symbol | null>(null);
  if (!tokenRef.current) {
    tokenRef.current = Symbol("surface-document-title");
  }
  const token = tokenRef.current;

  useIsomorphicLayoutEffect(() => {
    if (visible && title) {
      coordinator.setEntityTitle(token, title);
    } else {
      coordinator.clearEntityTitle(token);
    }
  }, [coordinator, token, visible, title]);

  useIsomorphicLayoutEffect(
    () => () => {
      coordinator.clearEntityTitle(token);
    },
    [coordinator, token],
  );
}
