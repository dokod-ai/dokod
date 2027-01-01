import "../../../../scripts/transformTestTypes.mjs";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { formatMatterTimelineTime } from "./matterTimelineTime.ts";

const zhDict: Record<string, string> = {
  "assistant.matters.time.now": "刚刚",
  "assistant.matters.time.minutesAgo": "{{count}}分钟前",
  "assistant.matters.time.hoursAgo": "{{count}}小时前",
  "assistant.matters.time.daysAgo": "{{count}}天前",
};

const enDict: Record<string, string> = {
  "assistant.matters.time.now": "Just now",
  "assistant.matters.time.minutesAgo": "{{count}}m ago",
  "assistant.matters.time.hoursAgo": "{{count}}h ago",
  "assistant.matters.time.daysAgo": "{{count}}d ago",
};

function makeTranslator(dict: Record<string, string>) {
  return (key: string, params?: Record<string, string | number>) => {
    let text = dict[key] ?? key;
    if (params) {
      for (const [k, v] of Object.entries(params)) {
        text = text.replace(`{{${k}}}`, String(v));
      }
    }
    return text;
  };
}

describe("formatMatterTimelineTime", () => {
  const now = Date.parse("2026-12-31T10:00:00.000Z");

  it("returns empty string for empty or invalid timestamps", () => {
    const t = makeTranslator(enDict);
    assert.equal(formatMatterTimelineTime("", t, now), "");
    assert.equal(formatMatterTimelineTime("not-a-date", t, now), "");
  });

  it("formats directional relative times in Chinese and English", () => {
    const tZh = makeTranslator(zhDict);
    const tEn = makeTranslator(enDict);

    assert.equal(formatMatterTimelineTime("2026-12-31T09:59:45.000Z", tZh, now), "刚刚");
    assert.equal(formatMatterTimelineTime("2026-12-31T09:59:45.000Z", tEn, now), "Just now");

    // Slight clock skew in the future clamps to "now"
    assert.equal(formatMatterTimelineTime("2026-12-31T10:02:00.000Z", tZh, now), "刚刚");

    assert.equal(formatMatterTimelineTime("2026-12-31T09:54:00.000Z", tZh, now), "6分钟前");
    assert.equal(formatMatterTimelineTime("2026-12-31T09:54:00.000Z", tEn, now), "6m ago");

    assert.equal(formatMatterTimelineTime("2026-12-31T07:30:00.000Z", tZh, now), "2小时前");
    assert.equal(formatMatterTimelineTime("2026-12-31T07:30:00.000Z", tEn, now), "2h ago");

    assert.equal(formatMatterTimelineTime("2026-12-28T09:00:00.000Z", tZh, now), "3天前");
    assert.equal(formatMatterTimelineTime("2026-12-28T09:00:00.000Z", tEn, now), "3d ago");
  });
});
