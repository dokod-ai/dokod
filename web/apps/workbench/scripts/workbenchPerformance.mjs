import { readFile } from "node:fs/promises";
import { relative, resolve } from "node:path";
import { gzipSync } from "node:zlib";

const KIB = 1024;
const ENTRY = "index.html";
const SHELL = "src/Workbench.tsx";

// Limits in KiB, raw / gzip. Rounded up from a clean production build with
// roughly 10–20% headroom. Each route total includes its shared entry and shell.
const SURFACES = [
  { name: "HTML entry", roots: [ENTRY], main: [500, 128], js: [1950, 585], css: [465, 71] },
  { name: "Workbench shell", roots: [SHELL], main: [618, 160], js: [2845, 825], css: [500, 78] },
  {
    name: "/workbench/",
    roots: [
      "src/modules/assistant/presentation/AssistantPage.tsx",
      "src/modules/assistant/presentation/AssistantTopbarRouterConversations.tsx",
    ],
    main: [110, 36], js: [4980, 1464], css: [1040, 160], assistant: true,
  },
  {
    name: "/workbench/usage",
    roots: ["src/modules/account-credits/presentation/center/UsagePage.tsx"],
    main: [44, 13], js: [2945, 855], css: [525, 82],
  },
  {
    name: "/workbench/drive",
    roots: ["src/modules/drive/presentation/DrivePage.tsx", "src/modules/drive/pageComposition.ts"],
    main: [44, 13], js: [2945, 855], css: [525, 82],
  },
  {
    name: "/workbench/workspaces",
    roots: ["src/modules/workspaces/presentation/WorkspacesPage.tsx"],
    main: [100, 28], js: [3035, 880], css: [745, 117],
  },
  {
    name: "/workbench/computers",
    roots: ["src/modules/computers/presentation/ComputersPage.tsx"],
    main: [50, 14], js: [3030, 875], css: [750, 118],
  },
  {
    name: "/workbench/extensions",
    roots: ["src/modules/computers/presentation/AccountConnectors.tsx"],
    main: [80, 23], js: [2955, 855], css: [510, 80],
  },
  {
    name: "/workbench/automations",
    roots: ["src/modules/automations/presentation/AutomationsPage.tsx", "src/modules/automations/pageComposition.ts"],
    main: [23, 8], js: [2915, 845], css: [535, 84],
  },
  {
    name: "/workbench/channels",
    roots: ["src/modules/assistant/presentation/AssistantChannelsPage.tsx"],
    main: [40, 11], js: [2885, 835], css: [510, 80],
  },
];

const CHAT_ENGINES =
  /\/node_modules\/(?:@tiptap\/|prosemirror-[^/]+\/|@assistant-ui\/react-markdown\/|react-markdown\/|remark-[^/]+\/)|\/shared\/chat\/(?:PromptEditor|ChatMarkdown)\.tsx$/;
const ON_DEMAND_ENGINES =
  /\/node_modules\/(?:@xterm\/|(?:mermaid|pele)\/|@dokod\/(?:office-preview|office-render)\/)|\/(?:DrivePreview|DriveItemViewerDialog|DriveDocumentViewer|PortalDocumentLoader|WorkspaceTerminalView|InboxItemDetailDrawer|LocalGitDiffDrawer|WorkbenchTaskDetailDrawers|PrimaryRouterDialog|AgentModelCard|AssistantSettingsDialog|HomeOutputsPanel)\.tsx$|\/(?:home-outputs-service|homeOutputsComposition|homeOutputs|idlePreloadQueue|telegram-service|registration-service|feishu-resources-service)\.ts$|\/web\/packages\/(?:file-viewer\/src\/(?:adapters|react|tiff)|office-preview|office-render)\//;

const workbenchRootModules = new Set(SURFACES.flatMap(({ roots }) => roots));

function htmlPreloads(html, base) {
  const hints = [];
  for (const [tag] of html.matchAll(/<link\b[^>]*>/gi)) {
    if (!/\brel="(?:modulepreload|stylesheet)"/i.test(tag)) continue;
    const href = /\bhref="([^"]+)"/i.exec(tag)?.[1];
    if (href?.startsWith(base)) hints.push(href.slice(base.length));
  }
  return hints;
}

export function collectStaticAssets(bundle, roots) {
  const paths = new Map(roots.map(file => [file, [file]]));
  for (const [file, chain] of paths) {
    const output = bundle[file];
    if (!output) throw new Error('Missing static Workbench asset: ' + chain.join(" → "));
    if (output.type !== "chunk") continue;
    for (const dependency of [...output.imports, ...(output.viteMetadata?.importedCss ?? [])]) {
      if (!paths.has(dependency)) paths.set(dependency, [...chain, dependency]);
    }
  }
  return paths;
}

export function findUnhintedEntryChunks(bundle, entry, hints) {
  const hinted = new Set(hints);
  return [...collectStaticAssets(bundle, [entry])]
    .filter(([file]) => file !== entry && file.endsWith(".js") && !hinted.has(file))
    .map(([, chain]) => chain.join(" → "));
}

// These lazy entries share styles with other pages. Vite remembers a
// failed preload URL even if it never attached a stylesheet to the document.
export const RECOVERY_ROOTS = {
  home: "src/modules/assistant/presentation/AssistantPage.tsx",
  workbench: "src/Workbench.tsx",
  assistantSettings: "src/modules/assistant/presentation/AssistantSettingsDialog.tsx",
  primaryRouter: "src/modules/assistant/presentation/PrimaryRouterDialog.tsx",
  driveItemViewer: "src/modules/drive/presentation/DriveItemViewerDialog.tsx",
  connectorGuidance: "src/modules/computers/presentation/ConnectorGuidanceDialog.tsx",
  taskPeek: "src/modules/assistant/presentation/TaskPeekOverlay.tsx",
  signedOut: "src/modules/assistant/presentation/SignedOutAssistantPage.tsx",
  signIn: "src/host/sign-in/SignInModal.tsx",
};

export function collectRecoveryAssets(bundle, base, entryAssets) {
  const manifest = {};
  for (const chunk of Object.values(bundle)) {
    if (chunk.type !== "chunk") continue;
    // Static and dynamic consumers can share a chunk with no facade.
    const ids = [chunk.facadeModuleId, ...Object.keys(chunk.modules ?? {})]
      .filter(Boolean).map(id => id.replaceAll("\\", "/"));
    for (const [key, root] of Object.entries(RECOVERY_ROOTS)) {
      if (!ids.some(id => id.endsWith("/" + root))) continue;
      const assets = collectStaticAssets(bundle, [chunk.fileName]);
      const css = [...assets.keys()]
        .filter(file => file.endsWith(".css") && !entryAssets.has(file))
        .map(file => base + file);
      if (css.length) manifest[key] = { js: [], css };
    }
  }
  return manifest;
}

export function findStaticLeaks(bundle, paths, forbiddenModule) {
  const leaks = [];
  for (const [file, chain] of paths) {
    const chunk = bundle[file];
    if (chunk.type !== "chunk") continue;
    const match = Object.entries(chunk.modules).find(([id, module]) =>
      module.renderedLength > 0 && forbiddenModule(id.replaceAll("\\", "/")),
    );
    if (match) leaks.push(chain.join(" → ") + ' contains ' + match[0]);
  }
  return leaks;
}

export function measureAsset(file, content) {
  return { file, raw: Buffer.byteLength(content), gzip: gzipSync(content).length };
}

function describeSize(raw, gzip) {
  return (raw / KIB).toFixed(1) + " raw / " + (gzip / KIB).toFixed(1) + " gzip KiB";
}

export function checkBudget(label, assets, [rawLimit, gzipLimit]) {
  const raw = assets.reduce((sum, asset) => sum + asset.raw, 0);
  const gzip = assets.reduce((sum, asset) => sum + asset.gzip, 0);
  if (raw <= rawLimit * KIB && gzip <= gzipLimit * KIB) return;
  const sortKey = gzip > gzipLimit * KIB ? "gzip" : "raw";
  const contributors = assets.toSorted((left, right) => right[sortKey] - left[sortKey])
    .slice(0, 5)
    .map(asset => asset.file + ' (' + describeSize(asset.raw, asset.gzip) + ')');
  return label + ': ' + describeSize(raw, gzip) +
    ' exceeds ' + rawLimit + ' raw / ' + gzipLimit + ' gzip KiB. Largest assets: ' + contributors.join(", ");
}

export function createWorkbenchPerformancePlugin() {
  let root;
  let base;
  return {
    name: "dokod-workbench-performance",
    apply: "build",
    configResolved(config) {
      root = config.root;
      base = config.base;
    },
    async writeBundle({ dir }, bundle) {
      const outputDir = resolve(root, dir);
      const fromRoot = (id) => relative(root, id).replaceAll("\\", "/");
      const chunksByRoot = new Map();
      for (const output of Object.values(bundle)) {
        if (output.type === "chunk" && output.facadeModuleId) {
          chunksByRoot.set(fromRoot(output.facadeModuleId), output.fileName);
        }
      }

      for (const id of workbenchRootModules) {
        if (!chunksByRoot.has(id)) this.error('Expected a separate Workbench chunk for ' + id);
      }
      const preloadFiles = htmlPreloads(String(bundle[ENTRY].source), base);
      const entryFiles = [chunksByRoot.get(ENTRY), ...preloadFiles];
      const sizes = new Map();
      const failures = findUnhintedEntryChunks(bundle, chunksByRoot.get(ENTRY), preloadFiles)
        .map(chain => "HTML entry static JS without modulepreload: " + chain);
      for (const surface of SURFACES) {
        const roots = [...entryFiles, ...surface.roots.map(id => chunksByRoot.get(id))];
        if (!surface.roots.includes(ENTRY)) roots.push(chunksByRoot.get(SHELL));
        const paths = collectStaticAssets(bundle, roots);
        const allowedRoots = new Set([ENTRY, ...surface.roots]);
        if (!surface.roots.includes(ENTRY)) allowedRoots.add(SHELL);
        const leaks = findStaticLeaks(bundle, paths, id => {
          const local = fromRoot(id);
          return (workbenchRootModules.has(local) && !allowedRoots.has(local)) ||
            ON_DEMAND_ENGINES.test(id) ||
            (!surface.assistant && CHAT_ENGINES.test(id));
        });
        failures.push(...leaks.map(leak => surface.name + ' static dependency: ' + leak));

        for (const file of paths.keys()) {
          if (!sizes.has(file)) sizes.set(file, measureAsset(file, await readFile(resolve(outputDir, file))));
        }
        const assets = [...paths.keys()].map(file => sizes.get(file));
        const checks = [
          checkBudget(surface.name + " main JS", [sizes.get(chunksByRoot.get(surface.roots[0]))], surface.main),
          checkBudget(surface.name + " static JS", assets.filter(asset => asset.file.endsWith(".js")), surface.js),
          checkBudget(surface.name + " static CSS", assets.filter(asset => asset.file.endsWith(".css")), surface.css),
        ];
        if (surface.roots.includes(ENTRY)) {
          for (const asset of assets.filter(asset => asset.file.endsWith(".css"))) {
            checks.push(checkBudget("HTML entry stylesheet", [asset], [465, 71]));
          }
        }
        failures.push(...checks.filter(Boolean));
      }

      if (failures.length) this.error(failures.join("\n"));
      this.info('Bundle budgets and static dependency isolation passed for ' + SURFACES.length + ' targets');
    },
  };
}
