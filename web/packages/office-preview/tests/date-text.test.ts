import assert from "node:assert/strict";
import { test } from "node:test";
import { dateText } from "@dokod/office-render/date-text";

const AFTERNOON = 46086.6048958333; // 2026-03-05 14:31:03

for (const [format, text] of [
  ["yyyy\\-mm\\-dd", "2026-03-05"],
  ["m/d/yy h:mm", "3/5/26 14:31"],
  ["[$-409]mmmm d, yyyy;@", "March 5, 2026"],
  ["ddd d-mmm", "Thu 5-Mar"],
  ['yyyy"年"m"月"d"日"', "2026年3月5日"],
  ["hh:mm:ss AM/PM", "02:31:03 PM"],
  ["mm:ss", "31:03"]
] as const) {
  test(`${format} reads ${text}`, () => {
    assert.equal(dateText(AFTERNOON, format), text);
  });
}

for (const format of [
  undefined,
  "General",
  "0.00",
  '#,##0 "days"',
  "#,##0 USD",
  "[Red]0%",
  "[h]:mm"
]) {
  test(`${format} is not a date format`, () => {
    assert.equal(dateText(AFTERNOON, format), undefined);
  });
}
