import { base as workbenchBase, outDir } from "./scripts/buildPaths.mjs";
import { collectRecoveryAssets, createWorkbenchPerformancePlugin, RECOVERY_ROOTS } from "./scripts/workbenchPerformance.mjs";
import { buildAnnotationAssets } from "@dokod/webview-annotations/build";
import { bootPrefetchDefaults, bootPrefetchRoutes } from "@dokod/sdk/boot-prefetch";
import { access, readdir, readFile, writeFile } from "node:fs/promises";
import { gzipSync } from "node:zlib";
import { createOfficePreviewAssetsPlugin } from "../../scripts/file-viewer-assets.mjs";
import { createVoiceInputAssetsPlugin } from "../../scripts/voice-input-assets.mjs";
import {
  BOOT_MANIFEST_PLACEHOLDER,
  BOOT_MANIFEST_SCRIPT_ID,
  BOOT_PREFETCH_PLACEHOLDER,
  BOOT_PREFETCH_SCRIPT_ID,
  BOOT_REPORT_SCRIPT_ID,
  BOOT_THEME_SCRIPT_ID,
  extractInlineExecutableScripts,
  serializeJsonForInlineScript,
} from "./boot/inlineBootPrefetch.mjs";
import { WORKBENCH_BOOT_REPORT_SCRIPT_HASH, WORKBENCH_BOOT_SCRIPT_HASH, WORKBENCH_BOOT_THEME_SCRIPT_HASH } from "../../../deployment/web-worker/worker.mjs";
import type { SurfaceAssetEntry } from "./src/shared/surfaceAssetPrefetch";
import { resolve } from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, minifySync, type Plugin } from "vite";

const verifyWorkbenchPerformance = process.env.DOKOD_VERIFY_WORKBENCH_PERFORMANCE === "1";

// A dictionary fetched on its own has no importer to accept its update.
// Vite otherwise treats that dead end as a reason to reload every open tab.
function localeDictionaryHmr(): Plugin {
  const directory = resolve(import.meta.dirname, "src/i18n/locales") + "/";
  return {
    name: "dokod-locale-dictionary-hmr",
    apply: "serve",
    hotUpdate({ file, modules }) {
      if (!file.startsWith(directory) || !file.endsWith(".ts")) return;
      return modules.filter((mod) => mod.type !== "js" || mod.importers.size > 0);
    },
  };
}

// heic2any contains the LGPL library libheif. The file viewer never previews HEIC
// (web/packages/file-viewer/src/presets/lite.ts), so the build leaves it out.
function omitHeicDecoder(): Plugin {
  const stub = "\0heic2any";
  return {
    name: "dokod-omit-heic-decoder",
    apply: "build",
    enforce: "pre",
    resolveId: (id) => (id === "heic2any" ? stub : null),
    load: (id) => (id === stub ? "export default undefined;" : null),
  };
}

function createAnnotationAssetsDevPlugin(): Plugin {
  const prefix = `${workbenchBase}annotation-assets/`;
  const allowed = new Set(["bridge.js", "renderer.js", "capture.html"]);
  let outDir = "";
  let ready: Promise<void> | null = null;
  return {
    name: "dokod-annotation-assets-dev",
    apply: "serve",
    configResolved(config) {
      outDir = resolve(config.root, "node_modules/.vite/annotation-assets");
    },
    configureServer(server) {
      const ensureBuilt = () => {
        if (!ready) ready = buildAnnotationAssets(outDir);
        return ready;
      };
      server.middlewares.use(async (request, response, next) => {
        const pathname = new URL(request.url ?? "/", "http://localhost").pathname;
        if (!pathname.startsWith(prefix)) return next();
        const fileName = pathname.slice(prefix.length);
        if (!allowed.has(fileName)) return next();
        try {
          await ensureBuilt();
          const body = await readFile(resolve(outDir, fileName));
          response.setHeader(
            "Content-Type",
            fileName.endsWith(".html") ? "text/html; charset=utf-8" : "text/javascript; charset=utf-8",
          );
          response.setHeader("Cache-Control", "no-store");
          response.end(body);
        } catch (error) {
          next(error);
        }
      });
    },
  };
}

function rewriteCopiedAssetQueries(): Plugin {
  return {
    name: "rewrite-copied-asset-queries",
    enforce: "pre",
    async resolveId(source, importer) {
      if (!importer || (!source.includes("?no-inline") && !source.includes("?figma-r1"))) return null;
      const rewritten = source.replace("?no-inline", "?url").replace("?figma-r1", "?url");
      const resolved = await this.resolve(rewritten, importer, { skipSelf: true });
      return resolved?.id ?? null;
    },
  };
}

/**
 * Minifies the inline boot style block in workbench index.html on production builds.
 */
function minifyInlineCss(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\s+/g, " ")
    .replace(/\s*([{};,>~])\s*/g, "$1")
    .replace(/:\s+/g, ":")
    .replace(/;}/g, "}")
    .trim();
}

function createDevBootPrefetchPlugin(): Plugin {
  const sourcePath = resolve(import.meta.dirname, "boot/boot-prefetch.inline.js");
  return {
    name: "dokod-dev-boot-prefetch",
    apply: "serve",
    async transformIndexHtml(html) {
      const raw = await readFile(sourcePath, "utf8");
      const manifestTag = `<script type="application/json" id="${BOOT_MANIFEST_SCRIPT_ID}">${serializeJsonForInlineScript({
        apiRoutes: bootPrefetchRoutes,
        ttlMs: bootPrefetchDefaults.ttlMs,
        homeDefaults: {
          pageSize: bootPrefetchDefaults.assistantHomePageSize,
          maxBodyBytes: bootPrefetchDefaults.assistantHomeMaxBodyBytes,
        },
      })}</script>`;
      const scriptTag = `<script id="${BOOT_PREFETCH_SCRIPT_ID}">${raw.trim()}</script>`;
      return html
        .replace(BOOT_MANIFEST_PLACEHOLDER, () => manifestTag)
        .replace(BOOT_PREFETCH_PLACEHOLDER, () => scriptTag);
    },
  };
}

function createHashBootAssetsPlugin(): Plugin {
  let outDir = "";
  let base = workbenchBase;
  let rawSurfaceAssetManifest: Record<string, SurfaceAssetEntry> = {};

  // Tier 1 (L2 pages + command palette), Tier 2 (high-frequency L3 drawers),
  // and Tier 3 (heavy engines — prefetched strictly last during idle time).
  const SURFACE_ENTRY_MATCHERS: ReadonlyArray<
    readonly [string, RegExp, "facade" | "fileName", idleOnly?: true]
  > = [
    // Tier 1: L2 sidebar pages & command palette
    ["home", /modules[\\/]assistant[\\/]presentation[\\/](?:AssistantPage|AssistantTopbarRouterConversations)\.tsx$/, "facade"],
    ["computers", /modules[\\/]computers[\\/]presentation[\\/]ComputersPage\.tsx$/, "facade"],
    ["workspaces", /modules[\\/]workspaces[\\/]presentation[\\/]WorkspacesPage\.tsx$/, "facade"],
    ["connectors", /modules[\\/]computers[\\/]presentation[\\/]AccountConnectors\.tsx$/, "facade"],
    ["assets", /modules[\\/]drive[\\/]presentation[\\/]DrivePage\.tsx$/, "facade"],
    ["usage", /modules[\\/]account-credits[\\/]presentation[\\/]center[\\/]UsagePage\.tsx$/, "facade"],
    ["automations", /modules[\\/]automations[\\/]presentation[\\/]AutomationsPage\.tsx$/, "facade"],
    ["channels", /modules[\\/]assistant[\\/]presentation[\\/]AssistantChannelsPage\.tsx$/, "facade"],
    ["commandPalette", /modules[\\/]command-palette[\\/]presentation[\\/]TopbarSearchDockModal\.tsx$/, "facade"],
    // Tier 2: High-frequency L3 drawers & surface dialogs
    ["installAgentDialog", /modules[\\/]computers[\\/]presentation[\\/]InstallAgentDialog\.tsx$/, "facade"],
    ["taskDetailDrawer", /modules[\\/]assistant[\\/]presentation[\\/]WorkbenchTaskDetailDrawers\.tsx$/, "facade"],
    ["inboxDetailDrawer", /modules[\\/]assistant[\\/]presentation[\\/]InboxItemDetailDrawer\.tsx$/, "facade"],
    ["localGitDiffDrawer", /modules[\\/]assistant[\\/]presentation[\\/]LocalGitDiffDrawer\.tsx$/, "facade"],
    ["drivePreview", /modules[\\/]drive[\\/]presentation[\\/]DrivePreview\.tsx$/, "facade"],
    ["drivePreview", /modules[\\/]drive[\\/]presentation[\\/]DriveItemViewerDialog\.tsx$/, "facade", true],
    ["driveUploads", /modules[\\/]drive[\\/]presentation[\\/]DriveUploads\.tsx$/, "facade"],
    ["automationEditor", /modules[\\/]automations[\\/]presentation[\\/]AutomationEditor\.tsx$/, "facade"],
    ["automationDetail", /modules[\\/]automations[\\/]presentation[\\/]AutomationDetail\.tsx$/, "facade"],
    ["channelDialogs", /modules[\\/]assistant[\\/]presentation[\\/](?:RegistrationDialog|FeishuResourcesDialog|SlackDialog|SlackChannelManageDialogs|TelegramDialog|DiscordDialog)\.tsx$/, "facade"],
    // Home's supplemental L3 assets are served only by the idle queue.
    ["taskDetailDrawer", /modules[\\/]assistant[\\/]presentation[\\/]TaskDetailConfiguration\.tsx$/, "facade", true],
    ["taskDetailDrawer", /modules[\\/]workspaces[\\/]presentation[\\/]TaskLiveWallPanel\.tsx$/, "facade", true],
    ["taskDetailDrawer", /modules[\\/]agent[\\/]presentation[\\/]SubTaskSidebarPanel\.tsx$/, "facade", true],
    ["taskDetailDrawer", /modules[\\/]workspaces[\\/]presentation[\\/]ComputerSidebarPanel\.tsx$/, "facade", true],
    ["inboxDetailDrawer", /modules[\\/]assistant[\\/]presentation[\\/]InboxDenoiseSettings\.tsx$/, "facade", true],
    ["taskDetailDrawer", /modules[\\/]web-preview[\\/]presentation[\\/]WebsitePreview\.tsx$/, "facade", true],
    ["taskDetailDrawer", /modules[\\/]web-preview[\\/]presentation[\\/]AttachmentPreviewPanel\.tsx$/, "facade", true],
    ["taskDetailDrawer", /modules[\\/]web-preview[\\/]presentation[\\/]WebsiteAnnotations\.tsx$/, "facade", true],
    ["taskDetailDrawer", /modules[\\/]assistant[\\/]presentation[\\/]AssistantSettingsDialog\.tsx$/, "facade", true],
    ["taskDetailDrawer", /modules[\\/]assistant[\\/]presentation[\\/]ComputerPreferenceSettings\.tsx$/, "facade", true],
    ["taskDetailDrawer", /shared[\\/]chat[\\/]QuickPromptLibraryModal\.tsx$/, "facade", true],
    ["taskDetailDrawer", /shared[\\/]chat[\\/]markdown[\\/]ChatChoiceHighlightOverlay\.tsx$/, "facade", true],
    ["taskDetailDrawer", /modules[\\/]drive[\\/]presentation[\\/]DriveItemViewerDialog\.tsx$/, "facade", true],
    ["taskDetailDrawer", /modules[\\/]computers[\\/]presentation[\\/]ConnectorGuidanceDialog\.tsx$/, "facade", true],
    // Tier 3: Heavy engines (fetch-only last-priority idle prefetch)
    ["inlineHtmlEngine", /shared[\\/]chat[\\/]inlineHtml[\\/]InlineHtmlEmbed\.tsx$/, "facade"],
    ["officeEngine", /(?:modules[\\/]drive[\\/]presentation[\\/]DriveDocumentViewer\.tsx|shared[\\/]PortalDocumentLoader\.tsx)$/, "facade"],
    ["terminalEngine", /modules[\\/]workspaces[\\/]presentation[\\/]WorkspaceTerminalView\.tsx$/, "facade"],
    ["mermaidEngine", /shared[\\/]chat[\\/]mermaidRenderer\.ts$/, "facade"],
  ];

  // Heavy static worker/WASM files belonging to Tier 3 officeEngine (validated against disk in writeBundle).
  const OFFICE_ENGINE_STATIC_FILES = [
    "ooxml-convert/dokod_ooxml_import.wasm",
    "ooxml-convert/dokod_ooxml_calc.wasm",
    "file-viewer/ppt/ppt-native.wasm",
    "file-viewer/pdf/pdf.worker.mjs",
  ] as const;

  async function collectEmittedFiles(rootDir: string, prefix = ""): Promise<Set<string>> {
    const out = new Set<string>();
    const entries = await readdir(rootDir, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        const nested = await collectEmittedFiles(resolve(rootDir, entry.name), rel);
        for (const item of nested) out.add(item);
      } else if (entry.isFile()) {
        out.add(rel);
      }
    }
    return out;
  }

  return {
    name: "dokod-hash-boot-assets",
    apply: "build",
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir);
      base = config.base.endsWith("/") ? config.base : `${config.base}/`;
    },
    generateBundle(_options, bundle) {
      const entryAssets = new Set<string>();
      const chunkMap = new Map<string, (typeof bundle)[string] & { type: "chunk" }>();
      for (const output of Object.values(bundle)) {
        if (output.type === "chunk") {
          chunkMap.set(output.fileName, output);
        }
      }
      for (const chunk of chunkMap.values()) {
        if (!chunk.isEntry) continue;
        const stack = [chunk.fileName];
        while (stack.length > 0) {
          const file = stack.pop()!;
          if (entryAssets.has(file)) continue;
          entryAssets.add(file);
          const c = chunkMap.get(file);
          if (!c) continue;
          for (const css of c.viteMetadata?.importedCss ?? []) entryAssets.add(css);
          for (const dep of c.imports) {
            if (!entryAssets.has(dep)) {
              stack.push(dep);
            }
          }
        }
      }

      const nextManifest: Record<string, SurfaceAssetEntry> = {};
      for (const [surfaceKey, matcher, matchMode, idleOnly] of SURFACE_ENTRY_MATCHERS) {
        const js = new Set<string>();
        const css = new Set<string>();
        const visited = new Map<string, number>();
        for (const chunk of chunkMap.values()) {
          const matched =
            matchMode === "facade"
              ? Boolean(
                  (chunk.facadeModuleId && matcher.test(chunk.facadeModuleId)) ||
                    Object.keys(chunk.modules ?? {}).some((id) => matcher.test(id)),
                )
              : matcher.test(chunk.fileName);
          if (!matched) continue;
          const collect = (fileName: string, depth: number) => {
            if (entryAssets.has(fileName) || (visited.get(fileName) ?? Infinity) <= depth) return;
            visited.set(fileName, depth);
            const target = chunkMap.get(fileName);
            if (!target) return;
            // Keep the JS prefetch depth bounded, but collect the full static
            // CSS closure for recovery when Vite skips a shared failed URL.
            if (depth <= 3 && target.code.trim().length > 0) {
              js.add(`${base}${target.fileName}`);
            }
            const importedCss = (target as { viteMetadata?: { importedCss?: Set<string> } })
              .viteMetadata?.importedCss;
            if (importedCss) {
              for (const cssFile of importedCss) {
                css.add(`${base}${cssFile}`);
              }
            }
            for (const dep of target.imports) {
              collect(dep, depth + 1);
            }
          };
          collect(chunk.fileName, 0);
        }
        const existing = nextManifest[surfaceKey];
        if (idleOnly) {
          if (verifyWorkbenchPerformance && (!existing || js.size === 0)) {
            this.error(`Missing idle prefetch asset for ${surfaceKey} (${matcher})`);
          }
          if (existing && (js.size > 0 || css.size > 0)) {
            nextManifest[surfaceKey] = {
              ...existing,
              idle: {
                js: [...new Set([...(existing.idle?.js ?? []), ...js])],
                css: [...new Set([...(existing.idle?.css ?? []), ...css])],
              },
            };
          }
        } else if (js.size > 0 || css.size > 0) {
          nextManifest[surfaceKey] = existing
            ? {
                ...existing,
                js: [...new Set([...existing.js, ...js])],
                css: [...new Set([...existing.css, ...css])],
              }
            : { js: [...js], css: [...css] };
        }
      }
      const recoveryAssets = collectRecoveryAssets(bundle, base, entryAssets);
      const mergedManifest: Record<string, SurfaceAssetEntry> = { ...nextManifest };
      for (const [key, recovery] of Object.entries(recoveryAssets)) {
        const existing = mergedManifest[key];
        mergedManifest[key] = existing
          ? {
              ...existing,
              css: [...new Set([...existing.css, ...recovery.css])],
            }
          : recovery;
      }
      rawSurfaceAssetManifest = mergedManifest;
    },
    async writeBundle() {
      const assetsDir = resolve(outDir, "assets");
      const emittedAssets = await readdir(assetsDir).catch(() => [] as string[]);
      const emittedFiles = await collectEmittedFiles(outDir);

      // Validate manifest against real emitted files on disk so deleted empty JS
      // wrapper chunks (e.g. CSS-only modules) never produce 404 prefetch hints.
      const surfaceAssetManifest: Record<string, SurfaceAssetEntry> = {};
      const toRelPath = (url: string): string | null =>
        url.startsWith(base) ? url.slice(base.length) : null;

      for (const [key, entry] of Object.entries(rawSurfaceAssetManifest)) {
        const validJs = entry.js.filter((url) => {
          const rel = toRelPath(url);
          return rel !== null && emittedFiles.has(rel);
        });
        const validIdle = entry.idle
          ? {
              js: entry.idle.js.filter((url) => {
                const rel = toRelPath(url);
                return rel !== null && emittedFiles.has(rel);
              }),
              css: entry.idle.css,
            }
          : undefined;
        if (
          validJs.length > 0 ||
          entry.css.length > 0 ||
          entry.other?.length ||
          (validIdle && (validIdle.js.length > 0 || validIdle.css.length > 0))
        ) {
          surfaceAssetManifest[key] = {
            ...entry,
            js: validJs,
            ...(validIdle ? { idle: validIdle } : {}),
          };
        }
      }

      // Attach verified Tier 3 Office WASM / worker assets on disk.
      const officeStaticUrls = OFFICE_ENGINE_STATIC_FILES.filter((rel) =>
        emittedFiles.has(rel),
      ).map((rel) => `${base}${rel}`);
      if (officeStaticUrls.length > 0) {
        const existing = surfaceAssetManifest.officeEngine ?? { js: [], css: [] };
        surfaceAssetManifest.officeEngine = {
          js: existing.js,
          css: existing.css,
          other: [...new Set([...(existing.other ?? []), ...officeStaticUrls])],
        };
      }

      const surfaceLoadedExclusions: Readonly<Record<string, readonly string[]>> = {
        taskDetailDrawer: ["home", "taskDetailDrawer"],
        inboxDetailDrawer: ["home", "inboxDetailDrawer"],
        drivePreview: ["assets", "drivePreview"],
      };
      for (const [key, entry] of Object.entries(surfaceAssetManifest)) {
        if (!entry.idle) continue;
        const excludeKeys = surfaceLoadedExclusions[key] ?? [key];
        const excluded = new Set<string>();
        for (const exKey of excludeKeys) {
          const exEntry = surfaceAssetManifest[exKey];
          if (!exEntry) continue;
          for (const url of exEntry.js) excluded.add(url);
          for (const url of exEntry.css) excluded.add(url);
        }
        const idleJs = entry.idle.js.filter((url) => !excluded.has(url));
        const idleCss = entry.idle.css.filter((url) => !excluded.has(url));
        surfaceAssetManifest[key] =
          idleJs.length > 0 || idleCss.length > 0
            ? { ...entry, idle: { js: idleJs, css: idleCss } }
            : { js: entry.js, css: entry.css, ...(entry.other ? { other: entry.other } : {}) };
      }

      // Compute exact gzipped transfer sizes once per unique preloadable URL so the
      // runtime idle prefetcher can pack 500 KiB gzip batches without repeating URLs.
      const recoveryOnlyKeys = new Set(Object.keys(RECOVERY_ROOTS).filter((key) => key !== "home"));
      const assetGzipBytes: Record<string, number> = {};
      for (const [key, entry] of Object.entries(surfaceAssetManifest)) {
        if (recoveryOnlyKeys.has(key)) continue;
        const urls = [
          ...entry.js,
          ...entry.css,
          ...(entry.other ?? []),
          ...(entry.idle?.js ?? []),
          ...(entry.idle?.css ?? []),
        ];
        for (const url of urls) {
          if (assetGzipBytes[url] !== undefined) continue;
          const rel = toRelPath(url);
          if (!rel || !emittedFiles.has(rel)) continue;
          try {
            const raw = await readFile(resolve(outDir, rel));
            const size = gzipSync(raw, { level: 6 }).length;
            if (size > 0) assetGzipBytes[url] = size;
          } catch {
            // Leave missing sizes undefined so runtime falls back cleanly.
          }
        }
      }

      if (verifyWorkbenchPerformance) {
        // The emitted manifest must cover every configured surface and point only
        // to files in the build output.
        const missingManifestAssets = [...new Set(SURFACE_ENTRY_MATCHERS.map(([key]) => key).concat(Object.keys(RECOVERY_ROOTS)))]
          .filter((key) => !surfaceAssetManifest[key])
          .map((key) => `${key}: no emitted prefetch assets`);
        for (const rel of OFFICE_ENGINE_STATIC_FILES) {
          if (!emittedFiles.has(rel)) missingManifestAssets.push(`officeEngine: ${base}${rel}`);
        }
        for (const [key, entry] of Object.entries(surfaceAssetManifest)) {
          const urls = [...entry.js, ...entry.css, ...(entry.other ?? []), ...(entry.idle?.js ?? []), ...(entry.idle?.css ?? [])];
          for (const url of urls) {
            const rel = toRelPath(url);
            if (!rel) {
              missingManifestAssets.push(`${key}: ${url} (unexpected base)`);
              continue;
            }
            try {
              await access(resolve(outDir, rel));
            } catch {
              missingManifestAssets.push(`${key}: ${url}`);
            }
          }
        }
        if (missingManifestAssets.length > 0) {
          throw new Error(
            `[dokod-hash-boot-assets] Prefetch manifest references missing build output(s):\n  - ${missingManifestAssets.join("\n  - ")}`,
          );
        }
      }
      const localeUrls: Record<string, string> = {};
      const localeChunkRe =
        /^(en|zh-CN|zh-TW|ja|es|pt-BR|ko|de|fr|it|tr|ru)\.core-[A-Za-z0-9_-]+\.js$/;
      let primaryLatinFontUrl: string | null = null;
      for (const file of emittedAssets) {
        const localeMatch = localeChunkRe.exec(file);
        if (localeMatch) {
          localeUrls[localeMatch[1]!] = `${base}assets/${file}`;
        }
        if (!primaryLatinFontUrl && /^inter-latin-wght-normal-[A-Za-z0-9_-]+\.woff2$/.test(file)) {
          primaryLatinFontUrl = `${base}assets/${file}`;
        }
      }

      const bootPrefetchSourcePath = resolve(import.meta.dirname, "boot/boot-prefetch.inline.js");
      const bootPrefetchRaw = await readFile(bootPrefetchSourcePath, "utf8");
      const bootPrefetchMin = minifySync("boot-prefetch.js", bootPrefetchRaw).code.trim();
      if (bootPrefetchMin.toLowerCase().includes("</script")) {
        throw new Error("[dokod-hash-boot-assets] Inlined boot-prefetch script must not contain </script");
      }
      const bootManifestPayload = {
        ...(Object.keys(localeUrls).length > 0 ? { locales: localeUrls } : {}),
        ...(Object.keys(surfaceAssetManifest).length > 0 ? { surfaceAssets: surfaceAssetManifest } : {}),
        ...(Object.keys(assetGzipBytes).length > 0 ? { assetGzipBytes } : {}),
        apiRoutes: bootPrefetchRoutes,
        ttlMs: bootPrefetchDefaults.ttlMs,
        homeDefaults: {
          pageSize: bootPrefetchDefaults.assistantHomePageSize,
          maxBodyBytes: bootPrefetchDefaults.assistantHomeMaxBodyBytes,
        },
      };
      const inlineBootManifestTag = `<script type="application/json" id="${BOOT_MANIFEST_SCRIPT_ID}">${serializeJsonForInlineScript(bootManifestPayload)}</script>`;
      const inlineBootPrefetchTag = `<script id="${BOOT_PREFETCH_SCRIPT_ID}">${bootPrefetchMin}</script>`;

      const indexPath = resolve(outDir, "index.html");
      let html = await readFile(indexPath, "utf8");
      if (!html.includes(BOOT_MANIFEST_PLACEHOLDER) || !html.includes(BOOT_PREFETCH_PLACEHOLDER)) {
        throw new Error(
          "[dokod-hash-boot-assets] Missing inline boot-prefetch placeholders in workbench index.html",
        );
      }
      html = html
        .replace(BOOT_MANIFEST_PLACEHOLDER, () => inlineBootManifestTag)
        .replace(BOOT_PREFETCH_PLACEHOLDER, () => inlineBootPrefetchTag);
      if (primaryLatinFontUrl && !html.includes(primaryLatinFontUrl)) {
        html = html.replace(
          "</head>",
          `    <link rel="preload" as="font" type="font/woff2" href="${primaryLatinFontUrl}" crossorigin />\n  </head>`,
        );
      }
      html = html.replace(
        /(<style\s+id="dokod-boot-style"[^>]*>)([\s\S]*?)(<\/style>)/,
        (_match, openTag: string, cssBody: string, closeTag: string) =>
          `${openTag}${minifyInlineCss(cssBody)}${closeTag}`,
      );
      if (verifyWorkbenchPerformance) {
        const scripts = extractInlineExecutableScripts(html);
        for (const [id, expectedHash] of [
          [BOOT_THEME_SCRIPT_ID, WORKBENCH_BOOT_THEME_SCRIPT_HASH],
          [BOOT_REPORT_SCRIPT_ID, WORKBENCH_BOOT_REPORT_SCRIPT_HASH],
          [BOOT_PREFETCH_SCRIPT_ID, WORKBENCH_BOOT_SCRIPT_HASH],
        ]) {
          const hash = scripts.find((script) => script.id === id)?.hash;
          if (hash !== expectedHash) {
            throw new Error(
              `[dokod-hash-boot-assets] Inline ${id} CSP hash drift detected!\n` +
                `  Computed: ${hash ?? "script missing"}\n` +
                `  Worker:   ${expectedHash}\n` +
                "  Update the matching hash in deployment/web-worker/worker.mjs.",
            );
          }
        }
      }
      await writeFile(indexPath, html, "utf8");
    },
  };
}

/**
 * Fails the production build if static ES module imports between emitted JS
 * chunks form a cycle. Circular chunk dependencies only appear in bundled
 * output (never in `vite dev`) and can leave top-level imported bindings
 * `undefined` at evaluation time (e.g. ProseMirror's `Branch.empty`).
 */
function createNoCircularChunksPlugin(): Plugin {
  return {
    name: "dokod-no-circular-chunks",
    apply: "build",
    generateBundle(_options, bundle) {
      const graph = new Map<string, string[]>();
      for (const [fileName, output] of Object.entries(bundle)) {
        if (output.type === "chunk") {
          graph.set(fileName, output.imports);
        }
      }

      let nextIndex = 0;
      const indices = new Map<string, number>();
      const lowlink = new Map<string, number>();
      const stack: string[] = [];
      const onStack = new Set<string>();
      const cycles: string[][] = [];

      const visit = (node: string) => {
        indices.set(node, nextIndex);
        lowlink.set(node, nextIndex);
        nextIndex += 1;
        stack.push(node);
        onStack.add(node);

        for (const dep of graph.get(node) ?? []) {
          if (!graph.has(dep)) continue;
          if (!indices.has(dep)) {
            visit(dep);
            lowlink.set(node, Math.min(lowlink.get(node)!, lowlink.get(dep)!));
          } else if (onStack.has(dep)) {
            lowlink.set(node, Math.min(lowlink.get(node)!, indices.get(dep)!));
          }
        }

        if (lowlink.get(node) === indices.get(node)) {
          const component: string[] = [];
          while (true) {
            const member = stack.pop()!;
            onStack.delete(member);
            component.push(member);
            if (member === node) break;
          }
          if (component.length > 1) {
            cycles.push(component.sort());
          }
        }
      };

      for (const node of graph.keys()) {
        if (!indices.has(node)) visit(node);
      }

      if (cycles.length > 0) {
        const details = cycles.map((c) => `  - ${c.join(" <-> ")}`).join("\n");
        this.error(
          `Circular static chunk dependency detected (${cycles.length} cycle(s)):\n${details}`,
        );
      }
    },
  };
}

export default defineConfig({
  base: workbenchBase,
  server: {
    // Workspace preview URLs preserve the public `<id>-preview.dokod.ai` Host header.
    allowedHosts: [".dokod.ai"],
  },
  plugins: [
    localeDictionaryHmr(),
    rewriteCopiedAssetQueries(),
    createAnnotationAssetsDevPlugin(),
    createDevBootPrefetchPlugin(),
    createNoCircularChunksPlugin(),
    omitHeicDecoder(),
    verifyWorkbenchPerformance && createWorkbenchPerformancePlugin(),
    react(),
    tailwindcss(),
    createOfficePreviewAssetsPlugin(resolve(import.meta.dirname, "../../..")),
    createVoiceInputAssetsPlugin(resolve(import.meta.dirname, "../../..")),
    createHashBootAssetsPlugin(),
  ],
  optimizeDeps: {
    // Keep scratch captures and Node-only test dependencies out of the browser scan.
    entries: ["index.html", "src/**/*.{ts,tsx,js,jsx}", "!src/**/*.test.{ts,tsx,js,jsx}"],
  },
  worker: {
    format: "es",
  },
  build: {
    outDir,
    emptyOutDir: true,
    cssCodeSplit: true,
    // Agent badges can be cached independently of the shell, including on pages without agents.
    assetsInlineLimit(path) {
      if (path.endsWith("-solid-badge.svg")) return false;
    },
    rolldownOptions: {
      output: {
        codeSplitting: {
          minSize: 20_000,
          groups: [
            {
              // Only the boot provider's MotionConfig dependencies belong with React.
              // Keep the rest of the animation engine behind motion-surfaces.
              name: "vendor-react",
              tags: ["$initial"],
              test: /node_modules[\\/](react|react-dom|scheduler|react-router|framer-motion|motion-dom|motion-utils)[\\/]/,
              priority: 30,
            },
            {
              name: "motion-surfaces",
              test: /node_modules[\\/]motion[\\/]/,
              priority: 29,
            },
            {
              // These controls are only used in secondary panels or on some pages.
              name: (id) => "vendor-ui-" + id.split(/[\\/]/).at(-2),
              includeDependenciesRecursively: false,
              test: /packages[\\/]ui-system[\\/]src[\\/]components[\\/](?:(?:empty|image-with-fallback|progress|search-input|segment-bar|viewport-menu-surface)[\\/]|highlighted-code[\\/]codeHighlighter\.ts)/,
              priority: 29,
              minSize: 0,
            },
            {
              // Only the settings and computer dialogs use checkboxes.
              name: "vendor-ui-checkbox",
              includeDependenciesRecursively: false,
              test: /(?:node_modules[\\/]@radix-ui[\\/]react-checkbox|packages[\\/]ui-system[\\/]src[\\/]components[\\/]checkbox)[\\/]/,
              priority: 29,
              minSize: 0,
            },
            {
              // Settings and some pages use selects.
              name: "vendor-ui-select",
              includeDependenciesRecursively: false,
              test: /(?:node_modules[\\/]@radix-ui[\\/]react-select|packages[\\/]ui-system[\\/]src[\\/]components[\\/]select)[\\/]/,
              priority: 29,
              minSize: 0,
            },
            {
              name: "vendor-ui",
              test(id) {
                return /(node_modules[\\/](radix-ui|@radix-ui|@floating-ui|sonner|class-variance-authority|clsx|tailwind-merge)[\\/]|packages[\\/]ui-i18n-runtime[\\/]|packages[\\/]ui-rich-text[\\/]src[\\/](core[\\/]|extensions[\\/]names\.ts)|packages[\\/]ui-system[\\/]src[\\/](components[\\/](avatar|badge|bare-icon-button|button|card|confirmation-dialog|content-loading-skeleton|context-menu|copy-feedback|dialog|dropdown-menu|input|mention-pill|menu-surface|page-header|popover|rolling-number|segment-bar|select|separator|skeleton|sonner|spinner|status-dot|switch|textarea|themed-image|toast|tooltip|underline-tabs[\\/]horizontalTabDrag)|icons[\\/](linear-icons|runtime-location-icons)\.tsx|lib[\\/]))/.test(id);
              },
              priority: 28,
            },
            {
              name: "vendor-state",
              test(id) {
                if (/clients[\\/]sdk[\\/](?:src|output)[\\/](?:workspace[\\/]actions(?:-transport|-schema)?|browser[\\/]live|assistant[\\/]matters|account[\\/]center)\.[cm]?[jt]s$/.test(id)) {
                  return false;
                }
                return /(node_modules[\\/](valtio|proxy-compare|@dokod[\\/]infra|@dokod[\\/]ws-client)[\\/]|clients[\\/]sdk[\\/])/.test(id);
              },
              priority: 26,
            },
            {
              name: "vendor-editor",
              test: /(node_modules[\\/](@tiptap|prosemirror-[^\\/]+|orderedmap|rope-sequence|w3c-keyname)[\\/]|packages[\\/]ui-rich-text[\\/]src[\\/](editor|at-panel)[\\/])/,
              priority: 24,
            },
            {
              // hast-util-to-html writes HTML for the code highlighter only, which loads on demand.
              name: "vendor-markdown",
              test: /node_modules[\\/](@assistant-ui|assistant-stream|react-markdown|remark-[^\\/]+|unified|micromark(?:-[^\\/]+)?|mdast-[^\\/]+|hast-(?!util-to-html[\\/])[^\\/]+|unist-[^\\/]+|vfile(?:-[^\\/]+)?|property-information|comma-separated-tokens|space-separated-tokens|devlop|decode-named-character-reference|character-entities|bail|trough|is-plain-obj)[\\/]/,
              priority: 22,
            },
            {
              // Keep ui-system Drawer separate from HTML boot entry while preventing
              // lazy drawers from pulling it away from Home/Workspaces.
              name: "vendor-ui-drawer",
              test: /packages[\\/]ui-system[\\/]src[\\/]components[\\/]drawer[\\/]/,
              priority: 20,
            },
            {
              // Home's conversation tabs and the computer pages' rails are sorted by dragging; unclaimed, this lands
              // in feature-computer-shared and drags the computer pages' components into Home.
              name: "vendor-ui-sortable",
              test: /packages[\\/]ui-system[\\/]src[\\/]components[\\/]sortable[\\/]/,
              priority: 20,
            },
            {
              // Drawn by the Extensions page and the search dialog only.
              name: "vendor-ui-tabs",
              test: /packages[\\/]ui-system[\\/]src[\\/]components[\\/]underline-tabs[\\/](?:index|underline-tabs)\.tsx$/,
              priority: 20,
              minSize: 0,
            },
            {
              // Claim all initial-entry app modules so lower-priority feature chunks can
              // never steal boot dependencies from index.html.
              name: "app-core",
              tags: ["$initial"],
              test(id) {
                return !/(?:index\.html|apps[\\/]workbench[\\/]src[\\/]main\.tsx)$/.test(id);
              },
              priority: 15,
            },
            {
              // Leaf modules shared across the Workbench shell and its routes without
              // bloating the initial HTML boot entry. Also claims tiny route barrels
              // so lazy feature chunks never steal shared shell modules.
              // The three brand marks are inlined and drawn by both Home's task rows and the
              // settings model picker; unclaimed, they land in lazy-settings and drag it into Home.
              // conversationInputs, localRunFile, replies and stop are read by the shell's thread services and by the conversation; the same holds for them.
              // workflowPaletteIntent is raised by the shell and taken by the editor; unclaimed, it drags the editor into the shell.
              // conversationFindLazy shares the shell's chunk dependency map; in the conversation chunk it would need its own.
              // longImage is read by both the shell's pageResourcePreloader and chat-markdown; unclaimed, it drags chat-markdown into the shell.
              // copyImage is read by the conversation and by the file viewer; unclaimed, it drags the viewer into Home.
              // workspaceNameContext and openComputerStatusContext are filled by the shell and read by chat-markdown; the same holds for them.
              // formatFileSize is read by the Drive page and by the conversation; unclaimed, it drags the conversation and the editor into Drive.
              // threadReadPosition is reported by the shell's account service and read by the conversation; the same holds for it.
              // sidebarCite is called by the shell for a file open in a tab and by the conversation; the same holds for it.
              // ModelLabel and compactModelLabel are used in the first primary notice, usage pages and conversations.
              // agentSignInToast is read by that notice and by the Agent cards; unclaimed, it drags the Computers page into the shell.
              // voiceInputSupport and VoiceInputPickerGate are read by the shell, the editor and Settings; the same holds for them.
              // microphoneHold tells the conversation and its composer of a call, which the shell holds; the same holds for it.
              // The shell maps cloud Browser tabs, and holds the pool of their views, before the conversation opens.
              // transientError is shared by Workbench services and lazy channel services; unclaimed, it drags lazy-channels into the shell.
              // githubConnection is shared by the Workbench services and GitHub's callback page; unclaimed, it drags the callback pages into the shell.
              // Tab indicators use needsYouItems before the Home panels and chat editor load.
              name: "app-shell-core",
              test: /(packages[\\/]ui-system[\\/]src[\\/]components[\\/](?:radio-indicator|page-hint)[\\/]|apps[\\/]workbench[\\/]src[\\/](shared[\\/]chat[\\/]artwork[\\/]models[\\/](?:claude-color|grok|openai)\.svg|shared[\\/](?:ConfirmPopover|RunningBars|copyImage|voiceInput[\\/](?:microphoneHold|voiceInputSupport|VoiceInputPickerGate)|formatFileSize|windowFocus|localeAffinity|websitePreconnect|agentSpotlight|agentSignInToast|useSurfaceBootReady|workspaceSpotlight|openComputerStatusContext|taskWorkspaceLocation|deferredForegroundTask|channelPresentation|imConnectionState|paintMatches|transientError|githubConnection|AssistantRoutingInlineLink|chat[\\/](?:agentArtwork|draftAttachments|videoPosterCache|promptThreadPeekContext|workflowPaletteIntent|GitHubPullRequestCard|quickPromptLibraryLazy|promptTemplatesIntent|mentions|conversation|defaultModelSelection|sendMotion|taskPromptHistory|skillChipCatalog|workflowSkill|markdownPlugins|longImage|workspaceNameContext|threadReadPosition|compactModelLabel|ModelLabel))\.tsx?|modules[\\/](?:[^\\/]+[\\/]contract\.ts|browser[\\/]application[\\/](?:openPanel|cloudBrowserTab|cloudLiveTabPool)\.ts|command-palette[\\/](?:application[\\/]commandPaletteService|domain[\\/](?:actions|highlight|paletteOutputs|query))\.ts|computer-directory[\\/]presentation(?:\.ts|[\\/]useCloudComputers\.ts)|computers[\\/](?:connectorCallbackComposition|domain[\\/](?:connector|computer))\.ts|agent[\\/](?:presentation[\\/](?:composerExtensionMentions\.ts|composerAskAssistantContext\.ts|websiteCommentImagesContext\.ts|inputMentionsContext\.ts|conversationFindLazy\.ts|sidebarCite\.ts|AgentWorkbench\.tsx|WorkbenchFrame\.tsx)|application[\\/]citeSidebarAttachment\.ts|domain[\\/](?:durableChoiceAnswers|conversationInputs|localRunFile|replies|stop)\.ts)|workspaces[\\/]domain[\\/](?:usage|telemetrySparkline)\.ts|drive[\\/](?:presentation\.ts|presentation[\\/]driveDocumentViewerPreload\.ts)|settings[\\/]presentation\.ts|voice-call[\\/]presentation\.tsx|assistant[\\/](?:presentation\.ts|domain[\\/](?:workspaceOverload|setup|routerTabActivity|handoffExecutionStatus|taskPeekActions|stopCommand|homeTaskStatus|homeTaskPeek|taskRunTiming|handoff-anchor|questionBinding|needsYouItems|computerMemoryRecovery|hostMemoryRecovery)\.ts|presentation[\\/](?:createAssistantProjectIntent|locateAssistantConversationIntent|LocalGitDiffDrawerGate|InboxItemDetailDrawerGate|inboxOrigin|AssistantHostedIntegrations)\.tsx?|application[\\/](?:router-conversations-service|right-pane-coordinator|lazy-channel-services)\.ts))))/,
              priority: 14,
            },
            {
              // Home and the computer pages share notices and paywall actions. Keep them out of
              // the shell on other routes, and out of the chunks that pull in the chat editor.
              // Both also count the running threads of a computer.
              name: "computer-notices",
              test: /(?:shared[\\/](?:NoticeBanner|IdleDeletionNotice)|account-credits[\\/]presentation[\\/]PaywallActions|agent[\\/]presentation[\\/]useLocalHandoff|workspaces[\\/]presentation[\\/]useRunningThreads)\.tsx?$/,
              priority: 14,
              minSize: 0,
            },
            {
              name: "composed-input",
              test: /packages[\\/]ui-react-hooks[\\/]/,
              priority: 20,
              minSize: 0,
            },
            {
              // actionPreview and composerPreview are used by Home's task and Inbox rows, the drawers, the conversation,
              // and the editor; unclaimed, they would tie those chunks together.
              name: "action-preview",
              test: /shared[\\/](?:actionPreview|chat[\\/]composerPreview)\.ts$/,
              priority: 14,
            },
            {
              // The frame every conversation card shares, with its reply, copy and time footer. Extensions, the
              // drawers and the conversation all use it; unclaimed, it ties the MCP settings to Home and the chat
              // engines to Extensions.
              name: "conversation-card-frame",
              test: /shared[\\/]chat[\\/](?:InteractiveCard|CardReplyFrame|AssistantMessageFooter|ReplyButton|SaveToInboxButton|ReplyQuoteLine|QuoteSource|MessageActionTooltip|messageTimestamp)\.tsx?$/,
              priority: 14,
              minSize: 0,
            },
            {
              // Read by the background listeners below and by the conversation; in chat-messages it
              // would drag the chat engines into every page.
              name: "unread-reply-state",
              test: /shared[\\/]chat[\\/]unreadAssistantReplyState\.ts$/,
              priority: 13.6,
            },
            {
              // Desktop notifications, conversation unread counts and the browser title start with
              // every page. Kept apart from the drawers so startup does not download those.
              name: "background-listeners",
              test: /(?:host[\\/]desktopNotifications|modules[\\/]assistant[\\/](?:application[\\/]router-tab-unread|infrastructure[\\/]web[\\/]bind-assistant-browser-attention))\.ts$/,
              priority: 13.6,
              minSize: 0,
            },
            {
              // The composer, the language picker and the settings row share it. Listed before
              // chat-editor, which would otherwise absorb it and drag the editor into settings.
              name: "voice-input",
              test: /shared[\\/]voiceInput[\\/](?:voiceInputEngine|voiceInputBrowserBridge|useVoiceInputLanguage|voiceInputLanguageNames|voiceInputRecommendation)\.ts$/,
              priority: 13.5,
              minSize: 0,
            },
            {
              // Keep core Home chat engines separate at priority 13.5 so lower-priority
              // chunks never absorb them.
              name: "chat-editor",
              test: /apps[\\/]workbench[\\/]src[\\/]shared[\\/]chat[\\/]PromptEditor\.tsx$/,
              priority: 13.5,
            },
            {
              name: "chat-markdown",
              test: /apps[\\/]workbench[\\/]src[\\/]shared[\\/]chat[\\/](?:ChatMarkdown\.tsx|markdown[\\/](?!(?:ChatChoiceHighlightOverlay|ChoiceQuoteCard|HighlighterStroke)\.tsx).+\.tsx?)$/,
              priority: 13.5,
            },
            {
              // QuestionReceipt, quoteSelection and taskContext are also read by the Inbox drawer; unclaimed, they
              // drag the conversation into it.
              name: "chat-messages",
              test: /apps[\\/]workbench[\\/]src[\\/](shared[\\/](?:TaskWorkspaceEnvironment|chat[\\/](?:ConversationMessages(?:Context)?|ConversationRunViews|ChatParticipant|ConversationMessageItem|useTranscriptRows|useTranscriptSlidingWindow|useTranscriptRevealMotion|useTranscriptNavigationHandles|useTranscriptEnterMotion|ChatLayout|ToolResult|reasoningEffortLabel|SkillChip|quickPromptsStore|textPreview|composerPlaceholder|TaskEarlierRounds|QuestionOptionCopy|QuestionOptionIndicator|QuestionReceipt|QuestionDetails|quoteSelection|quickPromptTemplates|useTaskPromptRounds|inlineHtml[\\/]inlineHtmlScroll))\.tsx?|modules[\\/](?:agent[\\/]domain[\\/](?:inlineChoiceDismissal|taskContext)\.ts|assistant[\\/](?:domain[\\/](?:routerSlotAvailability|primaryRouterSendGate)\.ts|presentation[\\/](?:useRailScrollFade|InboxSettingsDialog|usePrimaryRouterSendBlock)\.tsx?)))/,
              priority: 13.5,
            },
            {
              // Shared stylesheet used by AssistantChannelsPage and lazy settings dialogs
              // so AssistantChannelsPage does not pull lazy-settings JS for CSS alone.
              name: "assistant-settings-surface",
              minSize: 0,
              test: /apps[\\/]workbench[\\/]src[\\/]modules[\\/]assistant[\\/]presentation[\\/]assistantSettingsSurface\.css$/,
              priority: 12,
            },
            {
              // Shared helpers between AssistantChannelsPage and lazy channel setup dialogs.
              name: "feature-channels-shared",
              minSize: 0,
              test: /apps[\\/]workbench[\\/]src[\\/]modules[\\/]assistant[\\/](?:domain[\\/](?:slack|discord|telegram|channelListenerError|channels)\.ts|presentation[\\/]ChannelReadinessNotice\.tsx)/,
              priority: 12,
            },
            {
              // Shared lightweight connectors & custom MCP surfaces (used by Home & Extensions). The request cards
              // appear only in a conversation, and the dialog opens on request: both load on their own.
              name: "feature-connectors",
              test: /apps[\\/]workbench[\\/]src[\\/]modules[\\/](?:custom-mcp[\\/]presentation(?:\.ts|[\\/](?!CustomMCP(?:Cards|CallbackPage|Dialog)\.tsx))|computers[\\/]presentation[\\/]connectors[\\/]ConnectorModals\.tsx)/,
              priority: 12,
            },
            {
              // Shared sub-components for Workspaces & AgentHosts pages (non-lazy).
              // The usable-Agents list is read by both the Computers page and the lazy install dialog;
              // unclaimed, it lands in lazy-assistant-drawers and drags that into the page.
              // Both pages also show work regions, and where the assistant moves when its computer goes; unclaimed,
              // those land in lazy-settings with the chat engines.
              name: "feature-computer-shared",
              test: /apps[\\/]workbench[\\/]src[\\/](?:shared[\\/](?:SortableRail|AutoHeightMorph)\.tsx|modules[\\/](?:computers[\\/](?:presentation[\\/]agentCatalog|domain[\\/](?:sharedAgents|crossModelReviewHint))\.ts|assistant[\\/]presentation[\\/]RouterMigrationSection\.tsx|work-region[\\/]presentation(?:\.ts|[\\/](?!WorkRegionEntry\.tsx))))/,
              priority: 12,
              minSize: 0,
            },
            {
              // Only the dialogs that create a computer ask for its region. It brings the select with it.
              name: "work-region-entry",
              includeDependenciesRecursively: false,
              test: /work-region[\\/]presentation[\\/]WorkRegionEntry\.tsx$/,
              priority: 13,
              minSize: 0,
            },
            {
              // Agent card & management views shared by AgentHostsPage and lazy settings
              // (kept apart from feature-computer-shared so WorkspacesPage stays lean).
              name: "feature-agent-cards",
              test: /apps[\\/]workbench[\\/]src[\\/](?:shared[\\/]chat[\\/]ModelSource\.tsx|modules[\\/]agent-management[\\/]presentation(?:\.ts|[\\/](?!AgentLoginTerminal\.tsx)))/,
              priority: 12,
            },
            {
              // Lazy channel setup dialogs, services, and QR helpers (Channels page root stays separate).
              name: "lazy-channels",
              test: /apps[\\/]workbench[\\/]src[\\/]modules[\\/]assistant[\\/](?:presentation[\\/](?:SlackDialog|TelegramDialog|DiscordDialog|SlackChannelManageDialogs|FeishuResourcesDialog|RegistrationDialog|registration-qr)\.tsx?|application[\\/](?:telegram-service|registration-service|feishu-resources-service|pollError)\.ts|domain[\\/]feishu-resources\.ts)/,
              priority: 11,
            },
            {
              // General settings and the assistant settings share it; unclaimed, it drags lazy-settings into the former.
              name: "settings-navigation",
              test: /shared[\\/]useSettingsNavigation\.ts$/,
              priority: 12,
              minSize: 0,
            },
            {
              // Lazy settings dialogs, panels, work-region, and memory tree actions.
              name: "lazy-settings",
              test: /(packages[\\/]ui-system[\\/]src[\\/]components[\\/]setting-row[\\/]|apps[\\/]workbench[\\/]src[\\/]modules[\\/](?:settings[\\/]presentation[\\/]SettingsFaqPanel\.tsx|work-region[\\/]presentation(?:\.ts|[\\/])|assistant[\\/](?:presentation[\\/](?:AssistantSettingsDialog|PersonaSettingsSection|ComputerPreferenceSettings|WorkbenchSettingsPanels|AssistantTimeZoneSettings|GuestConversationSettings|InboxDenoiseSettings|PrimaryRouterDialog|useMemoryEditRealtimeSync)\.tsx?)))/,
              priority: 11,
            },
            {
              // Lazy Drive viewers, lightbox, and upload overlays (DrivePage root & Tier 3 officeEngine stay separate).
              name: "lazy-drive-overlays",
              test: /apps[\\/]workbench[\\/]src[\\/]modules[\\/]drive[\\/]presentation[\\/](?:DriveItemViewerDialog|DriveLightboxFrame|DrivePreview|DriveUploads)\.tsx/,
              priority: 11,
            },
            {
              // ThreadConversation renders subtask cards alongside historical messages.
              name: "agent-conversation",
              test: /modules[\\/]agent[\\/](?:presentation(?:\.ts|[\\/](?:SubTaskCard|LiveAssistantTaskFooter|ThreadInlineViews|useThreadRunAttachments)\.tsx|[\\/](?:useThreadTaskTrace|useAssistantReplyCollapse|useThreadHistoryPagination|useThreadUnreadAndConfirmationCues)\.ts)|domain[\\/](?:threadTaskTraceProjection|threadRunAttachmentsProjection)\.ts)$/,
              priority: 11.5,
            },
            {
              // Keep the Home panels and Agent setup separate from the route entry.
              name: "assistant-home",
              test: /modules[\\/]assistant[\\/](?:presentation[\\/](?:(?:HomeTasksPanel|HomeTaskCard|HomeTaskRailContextMenu|HomeTaskRailPeekHost|HomeTasksBackgroundDriver|HomeTasksTabVisibilityDriver|homeTaskRailShared|InboxPanel|AssistantAgentInstall|AssistantNeedsYouSection)\.tsx|(?:AssistantComputerCatalog|useHomeTaskArtifactActions|useHomeTaskHoverPeek|useHomeTaskRailProjection)\.ts)|domain[\\/](?:inboxTaskBacklinks|lightTrialConversation|homeTaskPeekEquality)\.ts)$/,
              priority: 12,
            },
            {
              // Floating proactive hints and the setup guide (no PromptEditor dependency).
              name: "lazy-onboarding",
              test: /apps[\\/]workbench[\\/]src[\\/](?:host[\\/](?:ProactiveUxHint(?:Card|Observer))\.tsx|modules[\\/](?:assistant[\\/](?:application[\\/]signedOutDraftRecovery\.ts|presentation[\\/]AssistantPrimarySetupGuide\.tsx)))/,
              priority: 11,
            },
            {
              // Independent lazy drawers, modals, and secondary panels.
              name: "lazy-assistant-drawers",
              test: /apps[\\/]workbench[\\/]src[\\/](?:shared[\\/](?:useBottomAnchorClearance\.ts|chat[\\/]QuickPromptLibraryModal\.tsx)|modules[\\/](?:handoffs[\\/]presentation[\\/]Handoffs\.tsx|agent[\\/](?:domain[\\/]previewChoiceDismissal\.ts|presentation[\\/]UnifiedAgentWorkspacePage\.tsx)|computers[\\/]presentation[\\/]InstallAgentDialog\.tsx|assistant[\\/]presentation[\\/](?:LocalGitDiffDrawer|PromptDebug|InboxPullRequestFiles|TaskDetailConfiguration|TaskRuntimeScene|HostMemoryRecoveryActions)\.tsx))/,
              priority: 10,
            },
            {
              // Keep file-viewer presets catalog separate from lazy preview shells
              // so Drive pageComposition never pulls chat/preview chunks.
              name: "file-viewer-presets",
              minSize: 0,
              test: /packages[\\/]file-viewer[\\/]src[\\/]presets/,
              priority: 12,
            },
            {
              // Lightweight lazy Tier 2 preview shells & website/image annotations.
              name: "lazy-preview-shell",
              test: /(packages[\\/]file-viewer[\\/]src[\\/]react[\\/]ImageFilePreview\.tsx|apps[\\/]workbench[\\/]src[\\/](?:shared[\\/](?:useCachedFileBuffer\.ts|OutputDocumentPreview\.tsx|image-annotation[\\/]ImageAnnotationOverlay\.tsx)|modules[\\/]web-preview[\\/]presentation[\\/](?:AttachmentPreviewPanel|WebsitePreview|WebsiteAnnotations)\.tsx))/,
              priority: 10,
            },
            {
              // Tier 3 inline HTML embed & transport helpers.
              name: "lazy-inline-html",
              test: /(packages[\\/]file-viewer[\\/]src[\\/]react[\\/]htmlPreviewTransport\.ts|apps[\\/]workbench[\\/]src[\\/]shared[\\/]chat[\\/]inlineHtml[\\/](?:InlineHtmlEmbed\.tsx|HtmlCoverFallback\.tsx|inlineHtmlPages\.ts))/,
              priority: 10,
            },
            {
              // Usage and the billing FAQ need plan and currency calculations without
              // the checkout session or OAuth callbacks.
              name: "account-pricing",
              test: /modules[\\/]account-credits[\\/]domain[\\/](?:plans|center)\.ts$/,
              priority: 12,
              minSize: 0,
            },
            {
              // Detail popovers should not import the conversation through their pointer timer.
              name: "resting-pointer",
              test: /shared[\\/]restingPointer\.ts$/,
              priority: 14,
              minSize: 0,
            },
            {
              // Token details share model art with Settings. The Agent mark belongs to the conversation.
              name: "model-brand",
              test: /shared[\\/]chat[\\/](?:ModelBrandIcon\.tsx|artwork[\\/]models[\\/](?!antigravity\.svg)[^/]+\.svg)$/,
              priority: 12,
              minSize: 0,
            },
            {
              // Lazy OAuth callback pages & account center.
              name: "lazy-callbacks-account",
              test: /apps[\\/]workbench[\\/]src[\\/]modules[\\/](?:computers[\\/]presentation[\\/]ConnectorMCPCallbackPage\.tsx|custom-mcp[\\/]presentation[\\/]CustomMCPCallbackPage\.tsx|settings[\\/](?:githubCallbackComposition\.ts|presentation[\\/]GitHubCallbackPage\.tsx)|account-credits[\\/](?:application[\\/]accountCenterSession|infrastructure[\\/]web[\\/]accountCenter|ports[\\/]accountCenter)\.ts)/,
              priority: 10,
            },
          ],
        },
      },
    },
  },
});
