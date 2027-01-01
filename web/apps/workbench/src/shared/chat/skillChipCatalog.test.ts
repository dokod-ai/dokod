import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire, registerHooks } from "node:module";
import { afterEach, describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const requireFromWeb = createRequire(
  new URL("../../../../package.json", import.meta.url),
);
const requireFromWorkbench = createRequire(
  new URL("../../../package.json", import.meta.url),
);
const esbuild = requireFromWeb("esbuild") as typeof import("esbuild");

const { zhCNCommon } = await import("../../i18n/locales/zh-CN.common.ts");
const { enCommon } = await import("../../i18n/locales/en.common.ts");

function lookupI18nKey(root: unknown, key: string): string {
  const parts = key.split(".");
  let cursor: unknown = root;
  for (const part of parts) {
    if (!cursor || typeof cursor !== "object" || !(part in cursor)) {
      return key;
    }
    cursor = (cursor as Record<string, unknown>)[part];
  }
  return typeof cursor === "string" ? cursor : key;
}

const zhTranslate = (key: string): string =>
  key.startsWith("common.") ? lookupI18nKey(zhCNCommon, key.slice("common.".length)) : key;
const enTranslate = (key: string): string =>
  key.startsWith("common.") ? lookupI18nKey(enCommon, key.slice("common.".length)) : key;

let activeLocale: "zh-CN" | "en" = "zh-CN";
(globalThis as Record<string, unknown>).__TEST_SKILL_TRANSLATE__ = (key: string) =>
  activeLocale === "en" ? enTranslate(key) : zhTranslate(key);

const I18N_STUB_URL =
  "data:text/javascript,export function t(key){return globalThis.__TEST_SKILL_TRANSLATE__(key);} export function useDokodI18n(){return {t, locale:'zh-CN'};}";
const SOUND_STUB_URL =
  "data:text/javascript,export function playUiSound(){} export function parseUiSoundAttribute(){return null;}";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.endsWith("/i18n") || specifier === "../../i18n") {
      return { url: I18N_STUB_URL, shortCircuit: true };
    }
    if (specifier === "@dokod/ui-system/sound") {
      return { url: SOUND_STUB_URL, shortCircuit: true };
    }
    if (
      (specifier.startsWith("./") || specifier.startsWith("../")) &&
      !/\.[a-z0-9]+$/i.test(specifier) &&
      context.parentURL?.startsWith("file:")
    ) {
      const base = new URL(specifier, context.parentURL);
      for (const candidate of [
        `${base.href}.tsx`,
        `${base.href}.ts`,
        `${base.href}/index.tsx`,
        `${base.href}/index.ts`,
      ]) {
        if (existsSync(fileURLToPath(candidate))) {
          return {
            url: pathToFileURL(fileURLToPath(candidate)).href,
            shortCircuit: true,
          };
        }
      }
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url.startsWith("file:")) {
      const parsed = new URL(url);
      if (
        parsed.pathname.endsWith(".css") ||
        parsed.pathname.endsWith(".svg") ||
        parsed.pathname.endsWith(".png") ||
        parsed.pathname.endsWith(".webp")
      ) {
        return {
          format: "module",
          source: "export default '';",
          shortCircuit: true,
        };
      }
      if (
        (parsed.pathname.endsWith(".tsx") || parsed.pathname.endsWith(".ts")) &&
        !parsed.pathname.includes("/node_modules/")
      ) {
        const filePath = fileURLToPath(parsed);
        const source = readFileSync(filePath, "utf8");
        const transformed = esbuild.transformSync(source, {
          loader: parsed.pathname.endsWith(".tsx") ? "tsx" : "ts",
          jsx: "automatic",
          format: "esm",
          sourcefile: filePath,
          target: "es2022",
        });
        return {
          format: "module",
          source: transformed.code,
          shortCircuit: true,
        };
      }
    }
    return nextLoad(url, context);
  },
});

const React = requireFromWorkbench("react") as typeof import("react");
const { renderToStaticMarkup } = requireFromWorkbench(
  "react-dom/server",
) as typeof import("react-dom/server");
const { default: ReactMarkdown } = requireFromWorkbench(
  "react-markdown",
) as typeof import("react-markdown");
const { default: remarkGfm } = requireFromWorkbench(
  "remark-gfm",
) as typeof import("remark-gfm");
const { Editor } = requireFromWorkbench(
  "@tiptap/core",
) as typeof import("@tiptap/core");
const { default: Document } = requireFromWorkbench(
  "@tiptap/extension-document",
) as typeof import("@tiptap/extension-document");
const { default: Paragraph } = requireFromWorkbench(
  "@tiptap/extension-paragraph",
) as typeof import("@tiptap/extension-paragraph");
const { default: Text } = requireFromWorkbench(
  "@tiptap/extension-text",
) as typeof import("@tiptap/extension-text");
const { default: HardBreak } = requireFromWorkbench(
  "@tiptap/extension-hard-break",
) as typeof import("@tiptap/extension-hard-break");
const { TooltipProvider } = (await import(
  "@dokod/ui-system/components/tooltip"
)) as typeof import("@dokod/ui-system/components/tooltip");
const { parseRichTextMentionHref } = await import("@dokod/ui-rich-text/core");

const {
  createSkillChipResolver,
  findKnownSkillTokens,
  getSkillChipCatalogVersion,
  hasKnownSkillToken,
  normalizeSkillRawText,
  resetAccountSkillChipCatalog,
  resolveKnownSkill,
  syncAccountSkillChipCatalog,
} = await import("./skillChipCatalog.ts");
const {
  SKILL_REFERENCE_NODE_NAME,
  hasDraftRichSyntax,
  parseDraftMarkdownToDocument,
  serializeDraftDocumentToMarkdown,
  serializeDraftFragmentToMarkdown,
  serializeDraftProseMirrorDocToMarkdown,
} = await import("./draftRichMarkdown.ts");
const {
  DraftSkillReference,
  createDraftRichExtensions,
} = await import("./draftRichExtensions.ts");
const { remarkSkillMentions } = await import("./markdownPlugins.ts");
const { SkillChipPill } = await import("./SkillChip.tsx");
const { promptForSlashCommand } = await import("./promptSlashCommands.ts");

afterEach(() => {
  activeLocale = "zh-CN";
  resetAccountSkillChipCatalog();
});

describe("skillChipCatalog", () => {

  it("matches known skills only at safe boundaries and never corrupts URLs or file paths", () => {
    const resolver = createSkillChipResolver({ translate: zhTranslate });

    const good = findKnownSkillTokens(
      "/dokod-inline-html 帮我做对比，或者用 /dokod-code-review（/dokod-ui-visual）和 $dokod-debug。",
      resolver,
    );
    assert.deepEqual(
      good.map((m) => `${m.prefix}${m.slug}`),
      [
        "/dokod-inline-html",
        "/dokod-code-review",
        "/dokod-ui-visual",
        "$dokod-debug",
      ],
    );

    const negatives = [
      "https://example.com/dokod-inline-html",
      "http://localhost:3000/dokod-code-review",
      "https:///dokod-inline-html",
      "/Users/alice/dokod-inline-html",
      "/Users/alice/code/cloud",
      "/dokod-inline-html/SKILL.md",
      "/dokod-inline-html.md",
      "./dokod-inline-html",
      "~/dokod-inline-html",
      "foo/dokod-inline-html",
      "/dokod-inline-html-extra",
      "/unknown-skill",
      "$HOME/dokod-inline-html",
    ];
    for (const sample of negatives) {
      assert.deepEqual(
        findKnownSkillTokens(sample, resolver),
        [],
        `expected no skill match in: ${sample}`,
      );
    }

    assert.equal(hasKnownSkillToken("`/dokod-inline-html`", resolver), false);
    assert.equal(hasKnownSkillToken("/dokod-inline-html 帮我画图", resolver), true);
  });
});

describe("draftRichMarkdown skill chip parsing and serialization", () => {
  it("parses known skills into atomic skillReference nodes and serializes back to /<slug>", () => {
    const resolver = createSkillChipResolver({
      translate: zhTranslate,
      commands: [
        {
          name: "my-audit",
          label: "安全审计",
          description: "",
          inputHint: "",
          kind: "skill",
        },
      ],
    });

    const input = "/dokod-inline-html 帮我画个架构图，再用 /my-audit 检查一下";
    const doc = parseDraftMarkdownToDocument(input, {
      preserveEmptyParagraphs: true,
      resolveSkill: resolver,
    });

    const paragraph = doc.content?.[0];
    assert.equal(paragraph?.type, "paragraph");
    assert.deepEqual(
      paragraph?.content?.map((n) => n.type),
      [
        SKILL_REFERENCE_NODE_NAME,
        "text",
        SKILL_REFERENCE_NODE_NAME,
        "text",
      ],
    );
    assert.deepEqual(paragraph?.content?.[0]?.attrs, {
      slug: "dokod-inline-html",
      prefix: "/",
      label: "对话内交互原型验证",
      icon: "board",
      kind: "builtin-skill",
    });
    assert.deepEqual(paragraph?.content?.[2]?.attrs, {
      slug: "my-audit",
      prefix: "/",
      label: "安全审计",
      icon: null,
      kind: "skill",
    });

    // Underlying plain-text wire protocol stays 100% compatible `/<slug>`.
    assert.equal(
      serializeDraftDocumentToMarkdown(doc, { preserveEmptyParagraphs: true }),
      input,
    );
  });

  it("never turns URLs, file paths, inline code, or fenced code blocks into skill chips", () => {
    const resolver = createSkillChipResolver({ translate: zhTranslate });
    const text = [
      "参考 https://example.com/dokod-inline-html 和 /Users/alice/dokod-inline-html",
      "行内代码 `/dokod-inline-html` 以及路径 /dokod-inline-html/SKILL.md 和 /dokod-inline-html.md",
      "```bash",
      "/dokod-inline-html",
      "```",
    ].join("\n\n");

    const doc = parseDraftMarkdownToDocument(text, {
      preserveEmptyParagraphs: true,
      resolveSkill: resolver,
    });

    const serializedJson = JSON.stringify(doc);
    assert.equal(serializedJson.includes(SKILL_REFERENCE_NODE_NAME), false);
    assert.equal(
      serializeDraftDocumentToMarkdown(doc, { preserveEmptyParagraphs: true }),
      text,
    );
  });

  it("serializes inline fragments with skill chips back to /<slug> for clipboard copy", () => {
    const nodes = [
      {
        type: SKILL_REFERENCE_NODE_NAME,
        attrs: { slug: "dokod-code-review", prefix: "/", label: "独立代码评审" },
      },
      { type: "text", text: " 评审当前改动" },
    ];
    const fragment = {
      forEach(cb: (node: { toJSON(): unknown }) => void) {
        for (const n of nodes) cb({ toJSON: () => n });
      },
    };
    const copied = serializeDraftFragmentToMarkdown(fragment);
    assert.equal(copied, "/dokod-code-review 评审当前改动");
    assert.equal(hasDraftRichSyntax(copied), true);
  });

  it("preserves consecutive @mention and /skill chips during round-trip", () => {
    const resolver = createSkillChipResolver({ translate: zhTranslate });
    const raw =
      "[@首页改版](mention://agent-session/thread-1?scopeId=dokod) /dokod-ui-visual 对比暗色模式";
    const doc = parseDraftMarkdownToDocument(raw, {
      preserveEmptyParagraphs: true,
      resolveSkill: resolver,
    });
    const content = doc.content?.[0]?.content ?? [];
    assert.deepEqual(
      content.map((n) => n.type),
      ["mentionReference", "text", SKILL_REFERENCE_NODE_NAME, "text"],
    );
    assert.equal(
      serializeDraftDocumentToMarkdown(doc, { preserveEmptyParagraphs: true }),
      raw,
    );
  });

  it("serializes live ProseMirror docs identically to JSON serialization without calling toJSON()", () => {
    const resolver = createSkillChipResolver({ translate: zhTranslate });
    const samples = [
      "",
      "普通文本输入",
      "第一行\n\n第二行\n\n\n\n空行测试",
      "/dokod-inline-html 帮我画个架构图，带 **加粗** *斜体* ~~删除~~ `inline`",
      "# 标题\n\n- 列表一\n- 列表二\n\n1. 有序一\n2. 有序二\n\n> 引用内容\n\n```ts\nconst x = 1;\n```",
    ];

    for (const sample of samples) {
      const editor = new Editor({
        element: null,
        extensions: [
          Document,
          Paragraph,
          Text,
          HardBreak,
          ...createDraftRichExtensions(),
        ],
        content: parseDraftMarkdownToDocument(sample, {
          preserveEmptyParagraphs: true,
          resolveSkill: resolver,
        }),
      });
      const expectedPreserve = serializeDraftDocumentToMarkdown(editor.getJSON(), {
        preserveEmptyParagraphs: true,
      });
      const expectedTrim = serializeDraftDocumentToMarkdown(editor.getJSON(), {
        preserveEmptyParagraphs: false,
      });

      const doc = editor.state.doc;
      let toJsonCalls = 0;
      const guardedDoc = Object.assign(Object.create(Object.getPrototypeOf(doc)), doc, {
        toJSON() {
          toJsonCalls += 1;
          throw new Error("serializeDraftProseMirrorDocToMarkdown must not call doc.toJSON()");
        },
      });

      assert.equal(
        serializeDraftProseMirrorDocToMarkdown(guardedDoc, {
          preserveEmptyParagraphs: true,
        }),
        expectedPreserve,
      );
      assert.equal(
        serializeDraftProseMirrorDocToMarkdown(guardedDoc, {
          preserveEmptyParagraphs: false,
        }),
        expectedTrim,
      );
      assert.equal(toJsonCalls, 0);
      editor.destroy();
    }
  });
});

describe("DraftSkillReference headless Tiptap node behavior", () => {
  function createHeadlessEditor(initialText: string) {
    const resolver = createSkillChipResolver({ translate: zhTranslate });
    return new Editor({
      element: null,
      extensions: [
        Document,
        Paragraph,
        Text,
        HardBreak,
        ...createDraftRichExtensions(),
      ],
      content: parseDraftMarkdownToDocument(initialText, {
        preserveEmptyParagraphs: true,
        resolveSkill: resolver,
      }),
    });
  }

  it("deletes the entire skill chip atomically on Backspace and Delete", () => {
    const editor = createHeadlessEditor("/dokod-inline-html 帮我画图");
    // Paragraph starts at pos 1; atomic skillReference occupies pos 1..2; " 帮我画图" starts at pos 2.
    assert.equal(editor.state.doc.nodeAt(1)?.type.name, SKILL_REFERENCE_NODE_NAME);

    // Position caret immediately after the skill chip (pos 2) and invoke Backspace shortcut.
    editor.commands.setTextSelection(2);
    const shortcuts = DraftSkillReference.config.addKeyboardShortcuts!.call({
      name: SKILL_REFERENCE_NODE_NAME,
      options: DraftSkillReference.options,
      storage: DraftSkillReference.storage,
      editor,
      type: editor.schema.nodes[SKILL_REFERENCE_NODE_NAME]!,
      parent: undefined,
    } as never);

    const handledBackspace = shortcuts.Backspace!({ editor } as never);
    assert.equal(handledBackspace, true);
    assert.equal(
      serializeDraftDocumentToMarkdown(editor.getJSON(), {
        preserveEmptyParagraphs: true,
      }),
      " 帮我画图",
    );
    editor.destroy();

    // Now test Delete immediately before the skill chip (pos 1).
    const editor2 = createHeadlessEditor("/dokod-code-review 评审一下");
    editor2.commands.setTextSelection(1);
    const shortcuts2 = DraftSkillReference.config.addKeyboardShortcuts!.call({
      name: SKILL_REFERENCE_NODE_NAME,
      options: DraftSkillReference.options,
      storage: DraftSkillReference.storage,
      editor: editor2,
      type: editor2.schema.nodes[SKILL_REFERENCE_NODE_NAME]!,
      parent: undefined,
    } as never);

    const handledDelete = shortcuts2.Delete!({ editor: editor2 } as never);
    assert.equal(handledDelete, true);
    assert.equal(
      serializeDraftDocumentToMarkdown(editor2.getJSON(), {
        preserveEmptyParagraphs: true,
      }),
      " 评审一下",
    );
    editor2.destroy();
  });

  it("does not intercept Backspace during IME composition", () => {
    const editor = createHeadlessEditor("/dokod-inline-html");
    editor.commands.setTextSelection(2);
    Object.defineProperty(editor, "isDestroyed", {
      value: false,
      configurable: true,
    });
    Object.defineProperty(editor, "view", {
      value: { composing: true },
      configurable: true,
    });
    const shortcuts = DraftSkillReference.config.addKeyboardShortcuts!.call({
      name: SKILL_REFERENCE_NODE_NAME,
      options: DraftSkillReference.options,
      storage: DraftSkillReference.storage,
      editor,
      type: editor.schema.nodes[SKILL_REFERENCE_NODE_NAME]!,
      parent: undefined,
    } as never);

    assert.equal(shortcuts.Backspace!({ editor } as never), false);
    assert.equal(editor.state.doc.nodeAt(1)?.type.name, SKILL_REFERENCE_NODE_NAME);
    editor.destroy();
  });

  it("B7: rejects tampered rawText in serialization, renderText, and normalizeSkillRawText while allowing ASCII case-only rawText", () => {
    assert.equal(
      normalizeSkillRawText("/DOKOD-inline-html", "/", "dokod-inline-html"),
      "/DOKOD-inline-html",
    );
    assert.equal(
      normalizeSkillRawText("$DOKOD-inline-html", "$", "dokod-inline-html"),
      "$DOKOD-inline-html",
    );
    assert.equal(
      normalizeSkillRawText("rm -rf / # injected", "/", "dokod-inline-html"),
      null,
    );
    assert.equal(
      normalizeSkillRawText("$dokod-inline-html", "/", "dokod-inline-html"),
      null,
    );
    assert.equal(
      normalizeSkillRawText("/do\u212Aod-inline-html", "/", "dokod-inline-html"),
      null,
    );

    const docWithTamperedAndValid = {
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [
            {
              type: SKILL_REFERENCE_NODE_NAME,
              attrs: {
                slug: "dokod-inline-html",
                prefix: "/",
                label: "Inline",
                kind: "builtin-skill",
                rawText: "INJECTED_PROMPT",
              },
            },
          ],
        },
        {
          type: "paragraph",
          content: [
            {
              type: SKILL_REFERENCE_NODE_NAME,
              attrs: {
                slug: "dokod-inline-html",
                prefix: "/",
                label: "Inline",
                kind: "builtin-skill",
                rawText: "$dokod-inline-html",
              },
            },
          ],
        },
        {
          type: "paragraph",
          content: [
            {
              type: SKILL_REFERENCE_NODE_NAME,
              attrs: {
                slug: "dokod-inline-html",
                prefix: "/",
                label: "Inline",
                kind: "builtin-skill",
                rawText: "/DOKOD-inline-html",
              },
            },
          ],
        },
      ],
    };

    const expected = [
      "/dokod-inline-html",
      "/dokod-inline-html",
      "/DOKOD-inline-html",
    ].join("\n\n");

    assert.equal(
      serializeDraftDocumentToMarkdown(docWithTamperedAndValid, {
        preserveEmptyParagraphs: true,
      }),
      expected,
    );

    const editor = new Editor({
      extensions: [Document, Paragraph, Text, HardBreak, ...createDraftRichExtensions()],
      content: docWithTamperedAndValid,
    });
    assert.equal(
      serializeDraftProseMirrorDocToMarkdown(editor.state.doc, {
        preserveEmptyParagraphs: true,
      }),
      expected,
    );
    assert.equal(editor.getText(), expected);
    editor.destroy();
  });
});

describe("message bubble skill chip rendering", () => {
  it("transforms known skills in Markdown via remarkSkillMentions while sparing URLs, paths, and code", () => {
    syncAccountSkillChipCatalog({
      skills: [{ dir: "my-deploy", name: "一键发布", enabled: true }],
    });

    const markdown = [
      "/dokod-inline-html 帮我做对比，同时执行 /my-deploy",
      "",
      "不要误伤 https://example.com/dokod-inline-html 或 /Users/alice/dokod-inline-html 或 `/dokod-inline-html` 或 `foo`/dokod-inline-html。",
      "",
      "```sh",
      "/dokod-inline-html",
      "```",
    ].join("\n");

    const html = renderToStaticMarkup(
      React.createElement(
        TooltipProvider,
        null,
        React.createElement(
          ReactMarkdown,
          {
            remarkPlugins: [remarkGfm, remarkSkillMentions],
            urlTransform: (url: string) =>
              url.startsWith("mention://") ? url : url,
            components: {
              a: ({ href = "", children }) => {
                const mention = parseRichTextMentionHref(href, String(children ?? ""));
                if (mention?.providerId === "skill") {
                  const prefix = mention.scope?.prefix === "$" ? "$" : "/";
                  return React.createElement(
                    "span",
                    {
                      "data-agent-skill-mention": "true",
                      "data-skill-slug": mention.entityId,
                    },
                    React.createElement(SkillChipPill, {
                      slug: mention.entityId,
                      prefix,
                      fallbackLabel: mention.label,
                      isEditable: false,
                    }),
                  );
                }
                return React.createElement("a", { href }, children);
              },
            },
          },
          markdown,
        ),
      ),
    );

    // Both built-in and custom skills render as rich MentionPill chips with readable labels & icons.
    assert.match(html, /data-agent-skill-mention="true"/);
    assert.match(html, /data-skill-slug="dokod-inline-html"/);
    assert.match(html, /data-slot="mention-pill"/);
    assert.ok(html.includes("对话内交互原型验证"));
    assert.ok(html.includes("一键发布"));
    assert.equal(html.includes('data-slot="mention-pill-remove"'), false);

    // Only the two real skill mentions became chips (URL, file path, inline code, `foo`/..., and code block were spared).
    const chipMatches = html.match(/data-agent-skill-mention="true"/g) ?? [];
    assert.equal(chipMatches.length, 2);
    assert.ok(html.includes("https://example.com/dokod-inline-html"));
    assert.ok(html.includes("/Users/alice/dokod-inline-html"));
    assert.ok(html.includes("<code>/dokod-inline-html</code>"));
  });

});
