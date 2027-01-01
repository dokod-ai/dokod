const { readdirSync, writeFileSync } = require("node:fs");
const { join } = require("node:path");

const { parseLocale } = require("../src/app/i18n/locale.ts");
const { messages } = require("../src/app/i18n/messages.ts");

/** The Info.plist entries in which macOS looks up why the app wants a permission. */
function permissionTexts(locale) {
  return { NSMicrophoneUsageDescription: messages[locale].permission.microphone };
}

/**
 * macOS words its permission prompts in the system language and takes our
 * sentence from that language's `InfoPlist.strings`. Electron ships a folder per
 * language, regional ones included (`es_419`, `pt_PT`): macOS picks the closest
 * folder even when it holds nothing, so each one we have words for gets them.
 */
function localizeBundle(resources) {
  const missing = new Set(Object.keys(messages));
  for (const folder of readdirSync(resources)) {
    const locale = folder.endsWith(".lproj") ? parseLocale(folder.slice(0, -".lproj".length)) : undefined;
    if (!locale) continue;
    const lines = Object.entries(permissionTexts(locale)).map(([key, value]) => `${key} = ${JSON.stringify(value)};\n`);
    writeFileSync(join(resources, folder, "InfoPlist.strings"), lines.join(""));
    missing.delete(locale);
  }
  if (missing.size) throw new Error(`No .lproj folder in ${resources} for: ${[...missing].join(", ")}`);
}

module.exports = { localizeBundle, permissionTexts };
