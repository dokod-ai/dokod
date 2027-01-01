import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import type { InboxItem } from "@dokod/sdk";

const requireWeb = createRequire(new URL("../../../../../package.json", import.meta.url));
const { build } = requireWeb("esbuild") as typeof import("esbuild");
const bundle = await build({
  entryPoints: [fileURLToPath(new URL("./inboxCard.ts", import.meta.url))],
  bundle: true,
  write: false,
  format: "cjs",
  platform: "node",
  external: ["react", "react-dom"],
  loader: { ".svg": "text", ".css": "empty" },
  logLevel: "silent",
});
const cardModule = { exports: {} as typeof import("./inboxCard") };
new Function("module", "exports", "require", bundle.outputFiles[0]!.text)(cardModule, cardModule.exports, createRequire(import.meta.url));
const { describeInboxItem } = cardModule.exports;

const t = ((key: string) => key) as never;

function mailItem(extra: Partial<InboxItem> = {}): InboxItem {
  return { id: "m1", originKind: "connector", originRef: "gmail", facts: { mail: { subject: "Contract" } }, ...extra } as InboxItem;
}

test("a card leads with the item's own title, and a merged card with what to do about its first member", () => {
  assert.equal(describeInboxItem(mailItem(), t, "en").headline, "Contract");
  const merged = mailItem({ group: { groupKey: "g", memberCount: 2, memberOrigins: ["gmail"], newestMemberAt: "" } });
  assert.equal(describeInboxItem(merged, t, "en").headline, "assistant.inbox.cards.mail.action");
});

test("a card without a title or a suggestion falls back to what the item is", () => {
  const chat = mailItem({ facts: { chatMessage: { chatName: "Team", text: "Ready?" } } });
  assert.equal(describeInboxItem(chat, t, "en").headline, "Team");
});
