import assert from "node:assert/strict";
import test from "node:test";
import { attributionProperties, readAttribution, withAttribution } from "@dokod/telemetry";

test("reads known parameters and the outside site that linked here", () => {
  const found = readAttribution(
    "https://dokod.ai/?utm_source=x&utm_campaign=%E9%A6%96%E5%8F%91&entryPoint=landing_hero&token=secret",
    "https://news.example.com/item?id=1",
  );
  assert.deepEqual(found, {
    entryPoint: "landing_hero",
    utm_source: "x",
    utm_campaign: "首发",
    entryReferrer: "news.example.com",
  });
  assert.equal(attributionProperties(found).entry_referrer, "news.example.com");
  assert.equal(attributionProperties(found).utm_medium, undefined);
});

test("leaves out addresses, links and dokod's own pages", () => {
  assert.deepEqual(
    readAttribution("https://dokod.ai/?utm_source=me%40example.com&utm_term=https%3A%2F%2Fa.b%2Fc&entryPoint=", "https://app.dokod.ai/tasks"),
    {},
  );
  assert.deepEqual(readAttribution("not a url", "about:blank"), {});
  assert.deepEqual(readAttribution("https://dokod.ai/", "https://notdokod.ai/"), { entryReferrer: "notdokod.ai" });
});

test("a link carries the attribution and keeps what it already says", () => {
  const link = withAttribution("https://dokod.ai/pricing?entryPoint=blog#plans", { entryPoint: "landing_nav", utm_source: "x" });
  assert.equal(link, "https://dokod.ai/pricing?entryPoint=blog&utm_source=x#plans");
  assert.equal(withAttribution("/pricing", { utm_source: "x" }), "/pricing");
});
