import "../../scripts/resolveTestModules.mjs";
import assert from "node:assert/strict";
import { describe, it } from "node:test";

const {
  ASSISTANT_LAST_SCREEN_CACHE_MAX_BYTES,
  ASSISTANT_LAST_SCREEN_CACHE_MAX_MESSAGES,
  ASSISTANT_LAST_SCREEN_CACHE_SCHEMA_VERSION,
  computeHydratedTailMessageIds,
  fitsAssistantPreviewByteBudget,
  matchesSelectedAssistantTab,
  parseAssistantLastScreenPreview,
  parsePreviewChoices,
  sanitizePreviewText,
  toPreviewConversationMessages,
} = await import("./assistantLastScreenCacheSchema.ts");

const { buildAssistantLastScreenPreview } = await import("./assistantLastScreenWriter.ts");

describe("assistantLastScreenCacheSchema", () => {
  it("strips signed URLs, #fragment credentials, data/blob URLs, HTML document bodies, and choices fences while keeping safe doc links and short HTML code fences", () => {
    const raw = [
      "Here is the summary.",
      "![chart](https://bucket.s3.amazonaws.com/chart.png?X-Amz-Signature=abc123&Expires=9999)",
      "[download](/v1/files/file-1/content?token=secret)",
      "[tunnel](https://tunnel.dokod.ai/open#ticket=one-time-xyz&token=abc)",
      "![inline](file:///workspace/report.html?render=inline)",
      "data:image/png;base64,AAAA",
      "```html\n<!doctype html><html><body>secret</body></html>\n```",
      "```html\n<button class=\"btn\">Click me</button>\n```",
      "```choices\nProceed\nCancel\n```",
      "Safe link: [docs](https://dokod.ai/docs?render=compact)",
    ].join("\n\n");

    const { text } = sanitizePreviewText(raw);
    assert.ok(text.includes("Here is the summary."));
    assert.ok(text.includes("[chart]"));
    assert.ok(text.includes("download"));
    assert.ok(text.includes("tunnel"));
    assert.ok(text.includes("https://dokod.ai/docs?render=compact"));
    assert.ok(text.includes('<button class="btn">Click me</button>'));
    assert.equal(text.includes("X-Amz-Signature"), false);
    assert.equal(text.includes("token=secret"), false);
    assert.equal(text.includes("ticket=one-time-xyz"), false);
    assert.equal(text.includes("render=inline"), false);
    assert.equal(text.includes("data:image/png"), false);
    assert.equal(text.includes("<!doctype html"), false);
    assert.equal(text.includes("```choices"), false);
  });

  it("sanitizes conversation titles and attachment names against fragment/signed URLs", () => {
    const preview = buildAssistantLastScreenPreview({
      accountId: "acc-1",
      epoch: 1,
      routerConversationId: "rc-1",
      threadId: "sess-1",
      agentKey: "codex",
      title: "Tunnel https://tunnel.dokod.ai/#ticket=secret123 notes",
      isMain: true,
      messages: [
        {
          id: "m-1",
          threadId: "sess-1",
          runId: "t-1",
          commandId: "",
          ordinal: "1",
          version: "1",
          role: "user",
          kind: "text",
          status: "completed",
          input: {
            text: "Check file",
            content: [
              {
                type: "file",
                name: "report https://s3.example.com/a?X-Amz-Signature=deadbeef .pdf",
                mimeType: "application/pdf",
              },
            ],
          },
        },
      ],
    });
    assert.ok(preview);
    assert.equal(preview.title, "Tunnel notes");
    assert.equal(preview.title.includes("secret123"), false);
    assert.equal(preview.messages[0]!.attachments?.[0]?.name, "report .pdf");
  });

  it("whitelists only display fields and attachment metadata, excluding tool payloads and drafts", () => {
    const preview = buildAssistantLastScreenPreview({
      accountId: "acc-1",
      epoch: 3,
      routerConversationId: "rc-1",
      threadId: "sess-1",
      agentKey: "antigravity",
      title: "Main Assistant",
      isMain: true,
      savedAt: 1_700_000_000_000,
      messages: [
        {
          id: "m-user-1",
          threadId: "sess-1",
          runId: "t-1",
          commandId: "cmd-1",
          ordinal: "1",
          version: "1",
          role: "user",
          kind: "text",
          status: "completed",
          occurredAtUnixMs: "1700000000000",
          input: {
            text: "Review this screenshot",
            content: [
              {
                type: "image",
                name: "screen.png",
                mimeType: "image/png",
                sizeBytes: 2048,
                attachmentId: "att-secret-id",
                sha256: "deadbeef",
              },
              { type: "text", text: "Review this screenshot" },
            ],
          },
        },
        {
          id: "m-tool-1",
          threadId: "sess-1",
          runId: "t-1",
          commandId: "cmd-1",
          ordinal: "2",
          version: "1",
          role: "assistant",
          kind: "tool_call",
          status: "completed",
          displayText: "should not be cached",
        },
        {
          id: "m-reason-1",
          threadId: "sess-1",
          runId: "t-1",
          commandId: "cmd-1",
          ordinal: "3",
          version: "1",
          role: "assistant",
          kind: "reasoning",
          status: "completed",
          displayText: "internal chain of thought",
        },
        {
          id: "m-hidden-commentary",
          threadId: "sess-1",
          runId: "t-1",
          commandId: "cmd-1",
          ordinal: "4",
          version: "1",
          role: "assistant",
          kind: "text",
          status: "completed",
          agentItem: { item: { assistantText: { text: "interim commentary", phase: "ASSISTANT_PHASE_COMMENTARY" } } },
          semantics: { userVisibleAssistantResponse: false },
          textBody: { text: "interim commentary" },
        },
        {
          id: "m-assistant-1",
          threadId: "sess-1",
          runId: "t-1",
          commandId: "cmd-1",
          ordinal: "5",
          version: "1",
          role: "assistant",
          kind: "text",
          status: "running",
          occurredAtUnixMs: "1700000005000",
          semantics: { userVisibleAssistantResponse: true },
          textBody: { text: "Looks clean!" },
        },
      ],
    });

    assert.ok(preview);
    assert.equal(preview.schemaVersion, ASSISTANT_LAST_SCREEN_CACHE_SCHEMA_VERSION);
    assert.equal(preview.messages.length, 2);

    const [userMsg, assistantMsg] = preview.messages;
    assert.equal(userMsg!.id, "m-user-1");
    assert.deepEqual(userMsg!.attachments, [
      { type: "image", name: "screen.png", mimeType: "image/png", sizeBytes: 2048 },
    ]);
    assert.equal("attachmentId" in (userMsg!.attachments![0] as Record<string, unknown>), false);
    assert.equal("sha256" in (userMsg!.attachments![0] as Record<string, unknown>), false);

    assert.equal(assistantMsg!.id, "m-assistant-1");
    assert.equal(assistantMsg!.status, "completed");
    assert.equal(assistantMsg!.text, "Looks clean!");

    const projected = toPreviewConversationMessages(preview, "acc-1");
    assert.equal(projected.length, 2);
    assert.equal(projected[0]!.input?.content?.[0]?.attachmentId, undefined);
  });

  it("keeps the last 5 assistant replies with context, enforces 15-message hard cap, and checks byte budget", () => {
    const many = Array.from({ length: 16 }, (_, i) => ({
      id: `m-${i + 1}`,
      threadId: "sess-1",
      runId: `t-${i + 1}`,
      commandId: "",
      ordinal: String(i + 1),
      version: "1",
      role: i % 2 === 0 ? "user" : "assistant",
      kind: "text",
      status: "completed",
      occurredAtUnixMs: String(1_700_000_000_000 + i * 1000),
      textBody: { text: "x".repeat(7500) },
    }));
    // Append an unanswered trailing user prompt after the 8th assistant reply.
    many.push({
      id: "m-17",
      threadId: "sess-1",
      runId: "t-17",
      commandId: "",
      ordinal: "17",
      version: "1",
      role: "user",
      kind: "text",
      status: "completed",
      occurredAtUnixMs: String(1_700_000_017_000),
      textBody: { text: "trailing question" },
    });

    const preview = buildAssistantLastScreenPreview({
      accountId: "acc-1",
      epoch: 1,
      routerConversationId: "rc-1",
      threadId: "sess-1",
      agentKey: "codex",
      title: "Big",
      isMain: true,
      messages: many,
    });
    assert.ok(preview);
    // 8 assistant replies (m-2..m-16): last 5 are m-8,m-10,m-12,m-14,m-16;
    // plus preceding user prompt m-7 and trailing user prompt m-17 => 11 messages (m-7..m-17).
    assert.equal(preview.messages.length, 11);
    assert.equal(preview.messages[0]!.id, "m-7");
    assert.equal(preview.messages[preview.messages.length - 1]!.id, "m-17");
    assert.equal(fitsAssistantPreviewByteBudget(preview, ASSISTANT_LAST_SCREEN_CACHE_MAX_BYTES), true);
    assert.equal(fitsAssistantPreviewByteBudget(preview, 1024), false);

    // Extreme all-user-messages scenario is capped at 15 messages.
    const allUser = Array.from({ length: 25 }, (_, i) => ({
      id: `u-${i + 1}`,
      threadId: "sess-1",
      runId: `tu-${i + 1}`,
      commandId: "",
      ordinal: String(i + 1),
      version: "1",
      role: "user" as const,
      kind: "text",
      status: "completed",
      occurredAtUnixMs: String(1_700_000_000_000 + i * 1000),
      textBody: { text: `user ${i + 1}` },
    }));
    const userOnlyPreview = buildAssistantLastScreenPreview({
      accountId: "acc-1",
      epoch: 1,
      routerConversationId: "rc-1",
      threadId: "sess-1",
      agentKey: "codex",
      title: "AllUser",
      isMain: true,
      messages: allUser,
    });
    assert.ok(userOnlyPreview);
    assert.equal(userOnlyPreview.messages.length, 15);
    assert.equal(userOnlyPreview.messages[0]!.id, "u-11");
  });

  it("enforces schemaVersion, accountId, epoch, and TTL on parse", () => {
    const valid = buildAssistantLastScreenPreview({
      accountId: "acc-1",
      epoch: 5,
      routerConversationId: "rc-1",
      threadId: "sess-1",
      agentKey: "codex",
      title: "Main",
      isMain: true,
      savedAt: 1_700_000_000_000,
      messages: [
        {
          id: "m-1",
          threadId: "sess-1",
          runId: "t-1",
          commandId: "",
          ordinal: "1",
          version: "1",
          role: "user",
          kind: "text",
          status: "completed",
          input: { text: "Hello" },
        },
      ],
    })!;

    assert.ok(
      parseAssistantLastScreenPreview(valid, {
        expectedAccountId: "acc-1",
        minEpoch: 5,
        now: 1_700_000_001_000,
      }),
    );
    assert.equal(
      parseAssistantLastScreenPreview(valid, {
        expectedAccountId: "acc-2",
        minEpoch: 5,
        now: 1_700_000_001_000,
      }),
      null,
    );
    assert.equal(
      parseAssistantLastScreenPreview(valid, {
        expectedAccountId: "acc-1",
        minEpoch: 6,
        now: 1_700_000_001_000,
      }),
      null,
    );
    assert.equal(
      parseAssistantLastScreenPreview(
        { ...valid, schemaVersion: ASSISTANT_LAST_SCREEN_CACHE_SCHEMA_VERSION + 1 },
        {
          expectedAccountId: "acc-1",
          minEpoch: 5,
          now: 1_700_000_001_000,
        },
      ),
      null,
    );
    assert.equal(
      parseAssistantLastScreenPreview(valid, {
        expectedAccountId: "acc-1",
        minEpoch: 5,
        now: 1_700_000_000_000 + 8 * 24 * 60 * 60 * 1000,
      }),
      null,
    );
  });

  it("matches selected tab from dokod.assistant.tabs.v1 and rejects local drafts", () => {
    const mainPreview = { routerConversationId: "rc-main", isMain: true };
    const sidePreview = { routerConversationId: "rc-side", isMain: false };

    assert.equal(matchesSelectedAssistantTab(mainPreview, "rc-main", false), true);
    assert.equal(matchesSelectedAssistantTab(mainPreview, "rc-other", false), false);
    assert.equal(matchesSelectedAssistantTab(mainPreview, "", false), true);
    assert.equal(matchesSelectedAssistantTab(sidePreview, "", false), false);
    assert.equal(matchesSelectedAssistantTab(sidePreview, "rc-side", false), true);
    assert.equal(matchesSelectedAssistantTab(mainPreview, "rc-main", true), false);
  });

  it("computes only newly arrived tail messages for handover entrance", () => {
    const previewMessages = [
      { id: "m-2", ordinal: "2" },
      { id: "m-3", ordinal: "3" },
    ];
    const liveMessages = [
      { id: "m-1", ordinal: "1" },
      { id: "m-2", ordinal: "2" },
      { id: "m-3", ordinal: "3" },
      { id: "m-4", ordinal: "4" },
      { id: "m-5", ordinal: "5" },
    ];
    const tail = computeHydratedTailMessageIds(previewMessages, liveMessages);
    assert.deepEqual([...tail], ["m-4", "m-5"]);
  });
});

it("reads old snapshots and only retains valid metrics belonging to sanitized assistant image references", () => {
  const urls = ["file:///tmp/one.png", "mention://artifact/two?scopeId=dokod", "https://example.org/three(1).jpg"];
  const input = {
    accountId: "account", epoch: 3, routerConversationId: "router", threadId: "thread",
    agentKey: "codex", title: "", isMain: true,
    messages: [{
      id: "reply", threadId: "thread", runId: "run", commandId: "", ordinal: "1", version: "1",
      role: "assistant", kind: "text", status: "completed",
      textBody: { text: [
        ...urls.map(url => `![](${url})`),
        "![private](https://example.org/a?token=secret)", "`![](file:///tmp/code.png)`",
      ].join("\n") },
    }],
  };
  const options = { expectedAccountId: input.accountId, minEpoch: input.epoch };
  const old = buildAssistantLastScreenPreview(input)!;
  assert.equal(old.messages[0]?.images, undefined);
  assert.deepEqual(parseAssistantLastScreenPreview(old, options), old);
  const preview = buildAssistantLastScreenPreview({
    ...input,
    imageMetrics: () => ({ width: 640, height: 480, sizeBytes: 2048, url: "blob:never" }),
  })!;
  assert.deepEqual(preview.messages[0]?.images, urls.map(src => ({ src, width: 640, height: 480, sizeBytes: 2048 })));
  assert.deepEqual(parseAssistantLastScreenPreview(preview, options), preview);
  const parsed = parseAssistantLastScreenPreview({
    ...old,
    messages: [{ ...old.messages[0], images: [
      null, { src: urls[0], width: Infinity, height: 4, sizeBytes: 13, url: "blob:never" },
      { src: urls[1], width: 12, height: -20, sizeBytes: -1 },
      { src: urls[1], sizeBytes: 0 },
      { src: urls[2], width: 100, height: 50, sizeBytes: 0.5 },
      { src: "file:///tmp/unknown", width: 1, height: 1 },
    ] }],
  }, options);
  assert.deepEqual(parsed?.messages[0]?.images, [
    { src: urls[0], sizeBytes: 13 }, { src: urls[2], width: 100, height: 50 },
  ]);
});

describe("assistantLastScreenCacheSchema choices whitelisting", () => {
  const base = {
    accountId: "acc-1", epoch: 4, routerConversationId: "rc-1", threadId: "sess-1",
    agentKey: "codex", title: "Main", isMain: true,
  };
  const reply = {
    id: "suggestion", threadId: base.threadId, runId: "r-1", commandId: "", ordinal: "1",
    version: "1", role: "assistant", kind: "text", status: "completed",
    textBody: { text: "Pick one\n```choices\nRetry\nSkip\n```" },
  } as const;

  it("stores only sanitized trailing labels and round-trips them separately from the body", () => {
    const preview = buildAssistantLastScreenPreview({
      ...base,
      messages: [{
        ...reply,
        textBody: { text: [
          "请确认下一步方案：", "~~~choices",
          "改成以电脑为主体，Agent 直接挂在对应电脑下",
          "保持上下两区 [secret](https://s3.example.com/a?X-Amz-Signature=deadbeef)",
          "帮我排查下 <script>alert(1)</script> 左侧栏入口", "~~~",
        ].join("\n") },
      }],
    });
    assert.ok(preview);
    const expected = ["改成以电脑为主体，Agent 直接挂在对应电脑下", "保持上下两区 secret", "帮我排查下 左侧栏入口"];
    assert.equal(preview.messages[0]?.text, "请确认下一步方案：");
    assert.deepEqual(preview.messages[0]?.choices, expected);
    const reparsed = parseAssistantLastScreenPreview(JSON.parse(JSON.stringify(preview)), {
      expectedAccountId: base.accountId, minEpoch: base.epoch,
    });
    assert.deepEqual(reparsed?.messages[0]?.choices, expected);
  });

  it("keeps the body without suggestions for invalid, non-final, running, truncated or dismissed choices", () => {
    for (const message of [
      { ...reply, textBody: { text: reply.textBody.text + "\nMore explanation" } },
      { ...reply, textBody: { text: "Pick one\n```choices\n" + "x".repeat(121) + "\n```" } },
      { ...reply, status: "running" as const },
      { ...reply, bodyTruncated: true },
      { ...reply, id: "dismissed" },
    ]) {
      const preview = buildAssistantLastScreenPreview({
        ...base, messages: [message], dismissedChoiceMessageIds: new Set(["dismissed"]),
      });
      assert.ok(preview?.messages[0]?.text.startsWith("Pick one"));
      assert.equal(preview.messages[0].choices, undefined);
    }
  });

  it("removes answered groups for both reply targets and structured quotes, preserving failed sends", () => {
    for (const input of [
      { text: "Retry", replyTo: { target: { messageId: reply.id, version: "1" } } },
      { text: "Retry", messageQuotes: [{ messageId: reply.id, text: "Pick one" }] },
    ]) {
      for (const status of ["completed", "failed"] as const) {
        const answer = {
          id: "answer", threadId: base.threadId, runId: "r-2", commandId: "", ordinal: "2",
          version: "1", role: "user", kind: "text", status, input,
        } as const;
        const preview = buildAssistantLastScreenPreview({ ...base, messages: [reply, answer] });
        assert.equal(preview?.messages[0]?.id, reply.id);
        assert.deepEqual(preview.messages[0].choices, status === "failed" ? ["Retry", "Skip"] : undefined);
      }
    }
  });

  it("bounds choice scanning and preserves up to 120 Unicode code points per option", () => {
    const full = "🚀".repeat(120);
    assert.deepEqual(parsePreviewChoices([full, "继续" + full]), [full, "继续" + "🚀".repeat(118)]);
    assert.deepEqual(parsePreviewChoices([...Array(15).fill(null), "last", "ignored"]), ["last"]);
  });

  it("remains backward compatible with old cached messages lacking choices and sanitizes malformed stored choices on read", () => {
    const legacy = {
      schemaVersion: ASSISTANT_LAST_SCREEN_CACHE_SCHEMA_VERSION,
      epoch: 2,
      accountId: "acc-1",
      routerConversationId: "rc-1",
      threadId: "sess-1",
      agentKey: "codex",
      title: "Legacy",
      isMain: true,
      savedAt: Date.now(),
      messages: [
        {
          id: "m-legacy",
          threadId: "sess-1",
          runId: "r-1",
          ordinal: "1",
          role: "assistant",
          status: "completed",
          occurredAtUnixMs: "1700000000000",
          text: "Old cached message without choices field",
        },
        {
          id: "m-malformed",
          threadId: "sess-1",
          runId: "r-2",
          ordinal: "2",
          role: "assistant",
          status: "completed",
          occurredAtUnixMs: "1700000001000",
          text: "With malformed choices",
          choices: [
            null,
            "",
            "   ",
            "Keep A",
            "Keep A",
            "Keep B <iframe src='x'></iframe>",
            "Keep C https://bucket.s3.amazonaws.com/x?token=secret",
            "Keep D",
            "Overflow E",
          ],
        },
      ],
    };

    const parsed = parseAssistantLastScreenPreview(legacy, {
      expectedAccountId: "acc-1",
      minEpoch: 2,
    });
    assert.ok(parsed);
    assert.equal(parsed.messages[0]?.choices, undefined);
    assert.deepEqual(parsed.messages[1]?.choices, [
      "Keep A",
      "Keep B",
      "Keep C",
      "Keep D",
    ]);
  });
});
