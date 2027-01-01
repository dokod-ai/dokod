import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { messages } from "../src/app/i18n/messages.ts";

const require = createRequire(import.meta.url);
const { localizeBundle } = require("./localize-bundle.cjs");
const builder = require("../electron-builder.cjs");

async function resourcesWith(t, folders) {
  const directory = await mkdtemp(join(tmpdir(), "dokod-localize-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  for (const folder of folders) await mkdir(join(directory, folder));
  return directory;
}

const required = ["en", "ja", "es", "pt_BR", "ko", "de", "zh_CN", "zh_TW", "fr", "it", "tr", "ru"].map((name) => `${name}.lproj`);

test("麦克风说明按语言写进应用包，地区变体用最接近的语言", async (t) => {
  const resources = await resourcesWith(t, [...required, "es_419.lproj", "pt_PT.lproj", "en_GB.lproj", "nl.lproj", "app"]);
  localizeBundle(resources);
  const text = async (folder) => {
    const file = join(resources, folder, "InfoPlist.strings");
    if (process.platform === "darwin") execFileSync("plutil", ["-lint", file]);
    return (await readFile(file, "utf8")).match(/^NSMicrophoneUsageDescription = (".*");\n$/u)?.[1];
  };
  for (const [folder, locale] of [
    ["zh_CN", "zh-CN"], ["zh_TW", "zh-TW"], ["pt_BR", "pt-BR"], ["ru", "ru"],
    ["es_419", "es"], ["pt_PT", "pt-BR"], ["en_GB", "en"],
  ]) assert.equal(JSON.parse(await text(`${folder}.lproj`)), messages[locale].permission.microphone, folder);
  assert.deepEqual(await readdir(join(resources, "nl.lproj")), []);
  assert.deepEqual(await readdir(join(resources, "app")), []);
});

test("应用包缺少某种语言的目录时打包失败", async (t) => {
  const resources = await resourcesWith(t, required.filter((folder) => folder !== "ja.lproj"));
  assert.throws(() => localizeBundle(resources), /for: ja$/);
});

test("没有翻译的系统语言看到英文说明", () => {
  assert.equal(builder.mac.extendInfo.NSMicrophoneUsageDescription, messages.en.permission.microphone);
});
