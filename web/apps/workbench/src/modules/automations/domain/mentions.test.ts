import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { it } from "node:test";
import { fileURLToPath } from "node:url";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (/^\.\.?\//.test(specifier) && !/\.[a-z0-9]+$/i.test(specifier) && context.parentURL?.startsWith("file:")) {
      const { href } = new URL(`${specifier}.ts`, context.parentURL);
      if (existsSync(fileURLToPath(href))) return { url: href, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});

const { automationMentionMarkdown, parseAutomationMention } = await import("./mentions.ts");
const { parseDraftMarkdownToDocument, serializeDraftDocumentToMarkdown } = await import(
  "../../../shared/chat/draftRichMarkdown.ts"
);
const { appendStagedPrompt } = await import("../../assistant/domain/stagedPrompt.ts");

for (const title of ["日报", "每日 [巡检]", "a\\b (c)", "@每周", "@ @日报", "@", ""]) {
  it(`adds the automation ${JSON.stringify(title)} to the composer only once`, () => {
    const entry = { kind: "mention", text: automationMentionMarkdown("auto_1", title) } as const;
    const once = appendStagedPrompt("草稿", entry);
    assert.ok(once.startsWith("草稿 ["));
    const written = serializeDraftDocumentToMarkdown(parseDraftMarkdownToDocument(once));
    assert.equal(appendStagedPrompt(written, entry), written);
    const href = /\((mention:[^)]+)\)$/.exec(written)?.[1];
    assert.deepEqual(parseAutomationMention(href ?? ""), { id: "auto_1" });
  });
}

it("knows an automation in the composer by its ID after it was renamed", () => {
  const draft = `${automationMentionMarkdown("auto_1", "日报")} `;
  const add = (id: string) =>
    appendStagedPrompt(draft, { kind: "mention", text: automationMentionMarkdown(id, "每日巡检") });
  assert.equal(add("auto_1"), draft);
  assert.notEqual(add("auto_10"), draft);
});
