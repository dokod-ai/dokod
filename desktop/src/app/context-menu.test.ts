import test from "node:test";
import assert from "node:assert/strict";

import {
  contextMenuTemplate,
  isExternalBrowserLink,
  isSafeImageDownloadUrl,
  type ContextMenuEditFlags,
  type ContextMenuInput,
} from "./context-menu.ts";
import { messages } from "./i18n/messages.ts";

const zhCN = messages["zh-CN"];
const en = messages.en;

const defaultFlags: ContextMenuEditFlags = {
  canUndo: false,
  canRedo: false,
  canCut: false,
  canCopy: false,
  canPaste: false,
  canSelectAll: false,
};

function makeInput(overrides: Partial<ContextMenuInput> = {}): ContextMenuInput {
  return {
    linkURL: "",
    srcURL: "",
    pageURL: "",
    mediaType: "none",
    hasImageContents: false,
    selectionText: "",
    isEditable: false,
    misspelledWord: "",
    dictionarySuggestions: [],
    editFlags: defaultFlags,
    ...overrides,
  };
}

test("只放行 http(s) 协议作为外部浏览器链接", () => {
  assert.equal(isExternalBrowserLink("https://example.com/path?a=1#b"), true);
  assert.equal(isExternalBrowserLink("http://localhost:3000/docs"), true);

  assert.equal(isExternalBrowserLink("mailto:user@example.com"), false);
  assert.equal(isExternalBrowserLink("tel:+8613800138000"), false);
  assert.equal(isExternalBrowserLink("file:///etc/passwd"), false);
  assert.equal(isExternalBrowserLink("javascript:alert(1)"), false);
  assert.equal(isExternalBrowserLink("smb://fileserver/share"), false);
  assert.equal(isExternalBrowserLink("vscode://file/tmp/a"), false);
  assert.equal(isExternalBrowserLink("dokod://open"), false);
  assert.equal(isExternalBrowserLink("data:text/html,<h1>x</h1>"), false);
  assert.equal(isExternalBrowserLink("not a url"), false);
  assert.equal(isExternalBrowserLink(""), false);
});

test("图片另存为只放行无凭据 http(s)、blob 与 data:image/*", () => {
  assert.equal(isSafeImageDownloadUrl("https://cdn.dokod.ai/pic.png"), true);
  assert.equal(isSafeImageDownloadUrl("http://localhost:3000/a.webp"), true);
  assert.equal(isSafeImageDownloadUrl("blob:https://app.dokod.ai/1234-5678"), true);
  assert.equal(isSafeImageDownloadUrl("data:image/png;base64,iVBORw0KGgo="), true);
  assert.equal(isSafeImageDownloadUrl("data:image/svg+xml,<svg></svg>"), true);

  assert.equal(isSafeImageDownloadUrl("https://user:pass@example.com/a.png"), false);
  assert.equal(isSafeImageDownloadUrl("file:///etc/passwd"), false);
  assert.equal(isSafeImageDownloadUrl("data:text/html,<script>alert(1)</script>"), false);
  assert.equal(isSafeImageDownloadUrl("javascript:alert(1)"), false);
  assert.equal(isSafeImageDownloadUrl("smb://host/share/a.png"), false);
  assert.equal(isSafeImageDownloadUrl("not a url"), false);
});

test("右键 http(s) 超链接提供在系统浏览器打开和复制链接，并跟随当前语言", () => {
  assert.deepEqual(
    contextMenuTemplate(makeInput({ linkURL: "  HTTPS://dreamina.capcut.com/ai-tool  " }), zhCN),
    [
      {
        id: "open-link-external",
        label: "在系统浏览器打开",
        url: "HTTPS://dreamina.capcut.com/ai-tool",
      },
      {
        id: "copy-link",
        label: "复制链接",
        url: "HTTPS://dreamina.capcut.com/ai-tool",
      },
    ],
  );

  assert.deepEqual(
    contextMenuTemplate(makeInput({ linkURL: "https://dokod.ai/docs" }), en),
    [
      { id: "open-link-external", label: "Open in System Browser", url: "https://dokod.ai/docs" },
      { id: "copy-link", label: "Copy Link", url: "https://dokod.ai/docs" },
    ],
  );
});

test("右键 mailto/tel 链接仅提供复制链接，不提供在系统浏览器打开", () => {
  assert.deepEqual(
    contextMenuTemplate(makeInput({ linkURL: "mailto:hi@dokod.ai" }), zhCN),
    [{ id: "copy-link", label: "复制链接", url: "mailto:hi@dokod.ai" }],
  );
  assert.deepEqual(
    contextMenuTemplate(makeInput({ linkURL: "tel:+10000000000" }), zhCN),
    [{ id: "copy-link", label: "复制链接", url: "tel:+10000000000" }],
  );
});

test("右键危险或非标准协议链接不展示链接操作项", () => {
  for (const url of [
    "javascript:void(0)",
    "file:///etc/passwd",
    "smb://host/share",
    "ssh://root@example.com",
    "vscode://file/a",
    "mention://agent-session/123?scopeId=dokod",
    "x-apple.systempreferences:com.apple.preference.security",
    "data:text/plain,hello",
    "not a url",
  ]) {
    assert.deepEqual(contextMenuTemplate(makeInput({ linkURL: url }), zhCN), [], url);
  }
});

test("右键图片提供复制图片、图片另存为和复制图片链接，并按协议收敛", () => {
  assert.deepEqual(
    contextMenuTemplate(
      makeInput({
        mediaType: "image",
        hasImageContents: true,
        srcURL: "https://cdn.dokod.ai/render.png",
      }),
      zhCN,
    ),
    [
      { id: "copy-image", label: "复制图片" },
      { id: "save-image-as", label: "图片另存为…", url: "https://cdn.dokod.ai/render.png" },
      { id: "copy-image-link", label: "复制图片链接", url: "https://cdn.dokod.ai/render.png" },
    ],
  );

  // data:image/* 与 blob: 允许另存为，但不提供复制图片链接
  assert.deepEqual(
    contextMenuTemplate(
      makeInput({
        mediaType: "image",
        hasImageContents: true,
        srcURL: "data:image/png;base64,iVBORw0KGgo=",
      }),
      zhCN,
    ),
    [
      { id: "copy-image", label: "复制图片" },
      { id: "save-image-as", label: "图片另存为…", url: "data:image/png;base64,iVBORw0KGgo=" },
    ],
  );

  // file:// 图片源不允许下载也不允许复制链接，仅允许复制已渲染像素
  assert.deepEqual(
    contextMenuTemplate(
      makeInput({
        mediaType: "image",
        hasImageContents: true,
        srcURL: "file:///etc/passwd",
      }),
      zhCN,
    ),
    [{ id: "copy-image", label: "复制图片" }],
  );

  // 未加载出图像内容时不展示图片菜单
  assert.deepEqual(
    contextMenuTemplate(
      makeInput({
        mediaType: "image",
        hasImageContents: false,
        srcURL: "https://cdn.dokod.ai/broken.png",
      }),
      zhCN,
    ),
    [],
  );
});

test("超链接包裹图片（<a><img></a>）同时命中时以分隔线分组展示", () => {
  assert.deepEqual(
    contextMenuTemplate(
      makeInput({
        linkURL: "https://dokod.ai/gallery",
        mediaType: "image",
        hasImageContents: true,
        srcURL: "https://cdn.dokod.ai/thumb.png",
      }),
      zhCN,
    ),
    [
      { id: "open-link-external", label: "在系统浏览器打开", url: "https://dokod.ai/gallery" },
      { id: "copy-link", label: "复制链接", url: "https://dokod.ai/gallery" },
      { type: "separator" },
      { id: "copy-image", label: "复制图片" },
      { id: "save-image-as", label: "图片另存为…", url: "https://cdn.dokod.ai/thumb.png" },
      { id: "copy-image-link", label: "复制图片链接", url: "https://cdn.dokod.ai/thumb.png" },
    ],
  );
});

test("同时选中文本并在超链接上右键时，以分隔线区分链接项与复制文本项", () => {
  const items = contextMenuTemplate(
    makeInput({
      linkURL: "https://dokod.ai/docs",
      selectionText: "Dreamina 工具",
      editFlags: { ...defaultFlags, canCopy: true },
    }),
    zhCN,
  );
  assert.deepEqual(items, [
    { id: "open-link-external", label: "在系统浏览器打开", url: "https://dokod.ai/docs" },
    { id: "copy-link", label: "复制链接", url: "https://dokod.ai/docs" },
    { type: "separator" },
    { role: "copy", label: "拷贝", enabled: true },
  ]);
});

test("可编辑区域保留标准编辑菜单、补充粘贴并匹配样式，并支持拼写检查建议", () => {
  const items = contextMenuTemplate(
    makeInput({
      isEditable: true,
      misspelledWord: "dokood",
      dictionarySuggestions: ["dokod", "docked"],
      editFlags: {
        canUndo: true,
        canRedo: false,
        canCut: true,
        canCopy: true,
        canPaste: true,
        canSelectAll: true,
      },
    }),
    zhCN,
  );
  assert.deepEqual(items, [
    { id: "replace-misspelling", label: "dokod", suggestion: "dokod" },
    { id: "replace-misspelling", label: "docked", suggestion: "docked" },
    { type: "separator" },
    { id: "add-to-dictionary", label: "将“dokood”添加到词典", word: "dokood" },
    { type: "separator" },
    { role: "undo", label: "撤销", enabled: true },
    { role: "redo", label: "重做", enabled: false },
    { type: "separator" },
    { role: "cut", label: "剪切", enabled: true },
    { role: "copy", label: "拷贝", enabled: true },
    { role: "paste", label: "粘贴", enabled: true },
    { role: "pasteAndMatchStyle", label: "粘贴并匹配样式", enabled: true },
    { role: "selectAll", label: "全选", enabled: true },
  ]);
});

test("拼写词没有候选建议时不插入拼写菜单区", () => {
  const items = contextMenuTemplate(
    makeInput({
      isEditable: true,
      misspelledWord: "asdfgh",
      dictionarySuggestions: [],
      editFlags: { ...defaultFlags, canPaste: false, canSelectAll: true },
    }),
    en,
  );
  assert.deepEqual(items, [
    { role: "undo", label: "Undo", enabled: false },
    { role: "redo", label: "Redo", enabled: false },
    { type: "separator" },
    { role: "cut", label: "Cut", enabled: false },
    { role: "copy", label: "Copy", enabled: false },
    { role: "paste", label: "Paste", enabled: false },
    { role: "pasteAndMatchStyle", label: "Paste and Match Style", enabled: false },
    { role: "selectAll", label: "Select All", enabled: true },
  ]);
});

test("工作台空白区域右键保持静默，内置浏览器空白区域展示页面级菜单", () => {
  assert.deepEqual(
    contextMenuTemplate(makeInput({ pageURL: "https://app.dokod.ai/chat", mode: "workbench" }), zhCN),
    [],
  );

  assert.deepEqual(
    contextMenuTemplate(
      makeInput({
        pageURL: "https://example.com/article",
        mode: "browser",
        canGoBack: true,
        canGoForward: false,
      }),
      zhCN,
    ),
    [
      { id: "browser-back", label: "后退", enabled: true },
      { id: "browser-forward", label: "前进", enabled: false },
      { id: "browser-reload", label: "重新加载" },
      { type: "separator" },
      { id: "copy-page-link", label: "复制当前页链接", url: "https://example.com/article" },
      { id: "open-page-external", label: "在系统浏览器打开当前页", url: "https://example.com/article" },
    ],
  );

  // 内置浏览器处于非 http(s) 页面（如 about:blank）时，只显示导航项，不提供外开/复制链接
  assert.deepEqual(
    contextMenuTemplate(
      makeInput({
        pageURL: "about:blank",
        mode: "browser",
        canGoBack: false,
        canGoForward: false,
      }),
      en,
    ),
    [
      { id: "browser-back", label: "Back", enabled: false },
      { id: "browser-forward", label: "Forward", enabled: false },
      { id: "browser-reload", label: "Reload" },
    ],
  );

  // 内置浏览器中右键命中具体链接时，仅显示链接菜单，不叠加页面级菜单
  assert.deepEqual(
    contextMenuTemplate(
      makeInput({
        linkURL: "https://example.com/target",
        pageURL: "https://example.com/article",
        mode: "browser",
        canGoBack: true,
      }),
      en,
    ),
    [
      { id: "open-link-external", label: "Open in System Browser", url: "https://example.com/target" },
      { id: "copy-link", label: "Copy Link", url: "https://example.com/target" },
    ],
  );
});
