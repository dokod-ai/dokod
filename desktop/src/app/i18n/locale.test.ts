import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { setImmediate as settle } from "node:timers/promises";

import { locale, onLocaleChange, setLocale, text } from "./current.ts";
import { followLocale, localeCookie, parseLocale, type LocaleCookies } from "./locale.ts";
import { messages } from "./messages.ts";
import { unreachableText } from "./unreachable.ts";

test("识别工作台存的值和系统语言", () => {
  const cases: [string | undefined, string | undefined][] = [
    // 工作台 Cookie 里的写法
    ["zh", "zh-CN"], ["zh-tw", "zh-TW"], ["pt-br", "pt-BR"], ["en", "en"],
    // 系统语言的写法
    ["zh-Hans-CN", "zh-CN"], ["zh-Hant-TW", "zh-TW"], ["zh-HK", "zh-TW"], ["en-CA", "en"], ["pt-PT", "pt-BR"], ["de_AT", "de"],
    ["nl-NL", undefined], ["eng", undefined], ["", undefined], [undefined, undefined],
  ];
  for (const [raw, expected] of cases) assert.equal(parseLocale(raw), expected, raw);
});

function fixture(stored?: string) {
  const origin = "https://app.dokod.test";
  const state = { stored, fail: false, applied: [] as string[] };
  let changed: ((event: unknown, cookie: { name: string }) => void) | undefined;
  const cookies: LocaleCookies = {
    async get(filter) {
      assert.deepEqual(filter, { url: origin, name: localeCookie });
      if (state.fail) throw new Error("cookie store is gone");
      return state.stored === undefined ? [] : [{ value: state.stored }];
    },
    on(_event, listener) { changed = listener; },
  };
  return {
    state,
    follow: (system: string[]) => followLocale(cookies, origin, () => system, locale => state.applied.push(locale)),
    async change(value: string | undefined, name = localeCookie) {
      state.stored = value;
      changed!(undefined, { name });
      await settle();
    },
  };
}

test("用户选过的语言优先，没选过时按系统语言，都不支持时用英文", async () => {
  for (const [stored, system, expected] of [
    ["ja", ["zh-Hans-CN"], "ja"],
    [undefined, ["nl-NL", "zh-Hans-CN", "en-US"], "zh-CN"],
    ["unknown", ["fr-FR"], "fr"],
    [undefined, ["nl-NL"], "en"],
    [undefined, [], "en"],
  ] as const) {
    const { state, follow } = fixture(stored);
    await follow([...system]);
    assert.deepEqual(state.applied, [expected]);
  }
});

test("工作台切换语言时跟着换，没有变化时不重复应用", async () => {
  const { state, follow, change } = fixture();
  await follow(["zh-Hans-CN"]);
  await change("ja");
  await change("ja");
  await change("ko", "session_id");
  assert.deepEqual(state.applied, ["zh-CN", "ja"]);
  await change(undefined);
  assert.deepEqual(state.applied, ["zh-CN", "ja", "zh-CN"]);
});

test("读不到 Cookie 时仍按系统语言", async () => {
  const { state, follow } = fixture("ja");
  state.fail = true;
  await follow(["de-DE"]);
  assert.deepEqual(state.applied, ["de"]);
});

test("每种语言的文案都不为空，带参数的句子都写出参数", () => {
  const visit = (value: unknown, path: string): void => {
    if (typeof value === "function") assert.ok(value("1.2.3").includes("1.2.3"), path);
    else if (typeof value === "string") assert.ok(value.trim(), path);
    else for (const [key, child] of Object.entries(value as object)) visit(child, `${path}.${key}`);
  };
  for (const [locale, text] of Object.entries(messages)) visit(text, locale);
});

test("导入弹窗的占位符在每种语言里都相同", () => {
  const slots = (words: Record<string, string>) =>
    Object.entries(words).map(([key, value]) => [key, (value.match(/\{\{\w+\}\}/g) ?? []).sort()]);
  const expected = Object.fromEntries(slots(messages.en.browserImport));
  for (const [locale, { browserImport }] of Object.entries(messages))
    assert.deepEqual(Object.fromEntries(slots(browserImport)), expected, locale);
});

test("页面里标注的每一处文案都有对应的条目", () => {
  const { menu, toolbar, diskAccess, later } = messages.en;
  for (const [page, words] of [
    ["../../browser/panel/browser-toolbar.html", { ...menu, ...toolbar }],
    ["../../computer/disk-access.html", { ...diskAccess, later }],
  ] as const) {
    const html = readFileSync(new URL(page, import.meta.url), "utf8");
    const keys = [...html.matchAll(/data-(?:text|label)="(\w+)"/g)].map(([, key]) => key!);
    assert.ok(keys.length, page);
    for (const key of keys) assert.ok(key in words, `${page}: ${key}`);
  }
});

test("切换语言时通知仍在显示的界面，停止后不再通知", () => {
  const seen: string[] = [];
  const stop = onLocaleChange(() => seen.push(`${locale} ${text.close}`));
  setLocale("zh-CN");
  setLocale("ja");
  stop();
  setLocale("en");
  assert.deepEqual(seen, ["zh-CN 关闭", "ja 閉じる"]);
});

test("网页没有名字时，打开应用的提示说“此网页”", () => {
  const { openApp } = messages["zh-CN"];
  assert.equal(openApp.detail(""), "此网页 想打开此应用。");
  assert.deepEqual(["Figma", "飞书"].map(openApp.open), ["打开 Figma", "打开飞书"]);
});

test("联系不上主进程时，按页面的语言说明", () => {
  assert.match(unreachableText("zh-CN"), /无法联系客户端/);
  assert.equal(unreachableText(""), unreachableText("en"));
});
