const { execFileSync } = require("node:child_process");
const { existsSync, readdirSync } = require("node:fs");
const { join, sep } = require("node:path");

// Everything the main process loads from disk. electron-builder pulls
// production dependencies in on its own; these are the files a broken build
// would silently omit, so afterPack refuses to ship without them.
function listHtmlBasenames(dir) {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listHtmlBasenames(full));
    else if (entry.name.endsWith(".html")) out.push(`dist/${entry.name}`);
  }
  return out;
}
const surfaces = listHtmlBasenames(join(__dirname, "src"));
const overlayArtworkDir = join(__dirname, "src/browser/overlay/artwork");
const overlayArtwork = existsSync(overlayArtworkDir)
  ? readdirSync(overlayArtworkDir, { withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => `dist/artwork/${entry.name}`)
  : [];

const { localizeBundle, permissionTexts } = require("./scripts/localize-bundle.cjs");
const { preloadBundles } = require("./scripts/preloads.cjs");

// Preload bundles the main process points at by path; a missing one silently
// disables the toolbar, the panel bridge, autofill or the import dialog.
const bundles = preloadBundles;

const expectedFiles = [
  "dist/main.mjs",
  "dist/local-browser-driver.mjs",
  ...bundles,
  ...surfaces,
  ...overlayArtwork,
  "build/icon.iconset/icon_128x128.png",
  "package.json",
];

const unpackedFiles = [
  "dist/local-browser-driver.mjs",
  "node_modules/@dokod/page-driver",
  "node_modules/diff",
  "node_modules/playwright-core",
];

// Pages in the system browser send the user back with `dokod://open`
// (src/app/app-link.ts). macOS only routes schemes the bundle's Info.plist claims.
const appLinkSchemes = ["dokod"];

module.exports = {
  appId: "ai.dokod.mac",
  productName: "dokod",
  artifactName: "dokod-${version}-${os}-${arch}.${ext}",
  directories: { output: "release" },
  // electron-builder only writes the update manifest (latest-mac.yml) when a
  // publish provider is configured; the workflow's `--publish never` leaves the
  // upload to its own step. Without this the feed has no manifest to point at.
  detectUpdateChannel: false,
  publish: [
    {
      provider: "generic",
      url: "https://dokod.ai/desktop/stable",
    },
  ],
  // electron-builder rewrites the array it is given in place, so the check in
  // afterPack reads its own list rather than the one handed over here.
  files: [...expectedFiles],
  protocols: [{ name: "dokod", schemes: [...appLinkSchemes] }],
  // The voice model is not in the bundle: only the manifest that pins it is.
  // It is read from Contents/Resources, next to the app archive.
  extraResources: [{ from: "voice-input.json", to: "voice-input.json" }],
  // The page driver starts Node processes that read its files, which works only outside
  // the archive. The process that imports it has to start there too.
  asarUnpack: unpackedFiles.map((file) => (file.startsWith("node_modules/") ? `${file}/**` : file)),
  mac: {
    target: [
      { target: "dmg", arch: ["arm64"] },
      { target: "zip", arch: ["arm64"] },
    ],
    icon: "build/icon.icns",
    minimumSystemVersion: "14.0",
    hardenedRuntime: true,
    // Hardened runtime refuses the microphone to an app without the audio-input
    // entitlement, and TCC answers with silence instead of prompting.
    entitlements: "build/entitlements.mac.plist",
    entitlementsInherit: "build/entitlements.mac.plist",
    // macOS asks the user once, with this text, before any page can open the
    // microphone. Without the key the request fails and voice input is dead.
    // This is what system languages without a translation see; afterPack adds the others.
    extendInfo: permissionTexts("en"),
    // Preserve native/scripts/build.mjs identities and minimal entitlements under Contents/Helpers/.
    signIgnore: ["/Contents/Helpers/"],
    gatekeeperAssess: false,
    notarize: true,
    category: "public.app-category.developer-tools",
  },
  // The disk image is signed as well: Gatekeeper assesses the container a user
  // actually downloads, and rejects an unsigned image even when the app inside
  // it is notarized.
  dmg: { sign: true },
  // LZMA makes the disk image about a quarter smaller than the default zlib.
  // electron-builder passes `format` straight to hdiutil, but its config schema
  // does not list ULMO, so it is set once the config has been validated.
  // Without this hook the image is an ordinary UDZO, which verify-dmg.mjs refuses.
  beforePack({ packager }) {
    packager.config.dmg.format = "ULMO";
  },
  async afterPack({ appOutDir, packager }) {
    const { listPackage } = require("@electron/asar");
    const bundle = `${packager.appInfo.productFilename}.app`;
    const contents = join(appOutDir, bundle, "Contents");
    const { packComputer } = await import("./scripts/pack-computer.mjs");
    const { installBundledLoginItem } = await import("./src/computer/launch-agent.ts");
    const { buildLoginItem } = await import("./native/scripts/login-item.mjs");
    await packComputer(contents);
    const loginItem = await installBundledLoginItem(contents);
    execFileSync("plutil", ["-lint", loginItem], { stdio: "inherit" });
    const loginAddon = join(contents, "Resources/login-item.node");
    await buildLoginItem({ out: loginAddon });
    if (!existsSync(loginAddon)) throw new Error(`Missing login item addon: ${loginAddon}`);
    const resources = join(contents, "Resources");
    localizeBundle(resources);
    const icon = join(resources, "icon.icns");
    if (!existsSync(icon)) throw new Error(`Missing app icon: ${icon}`);
    const voiceInput = join(resources, "voice-input.json");
    if (!existsSync(voiceInput)) {
      throw new Error(
        `Missing voice input manifest: ${voiceInput}. Run node scripts/voice-input-manifest.mjs`,
      );
    }
    for (const file of unpackedFiles) {
      const path = join(resources, "app.asar.unpacked", file);
      if (!existsSync(path)) throw new Error(`Missing unpacked file: ${path}`);
    }
    const plist = join(contents, "Info.plist");
    let urlTypes = [];
    try {
      urlTypes = JSON.parse(
        execFileSync("plutil", ["-extract", "CFBundleURLTypes", "json", "-o", "-", plist], { encoding: "utf8" }),
      );
    } catch {
      // A bundle without the key claims no scheme; the check below says which.
    }
    const claimed = urlTypes.flatMap((type) => type.CFBundleURLSchemes ?? []);
    for (const scheme of appLinkSchemes) {
      if (!claimed.includes(scheme)) throw new Error(`Info.plist does not claim ${scheme}://: ${plist}`);
    }
    const archive = join(resources, "app.asar");
    if (!existsSync(archive)) throw new Error(`Missing package archive: ${archive}`);
    const packaged = new Set(
      listPackage(archive).map((entry) => entry.replace(/^\//u, "")),
    );
    for (const file of expectedFiles) {
      if (!packaged.has(file)) {
        throw new Error(`Missing packaged resource: ${file}`);
      }
    }
  },
};
