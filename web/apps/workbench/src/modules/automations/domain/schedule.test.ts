import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const I18N_STUB_URL =
  "data:text/javascript,export function getDokodLocale(){return 'en';}export function t(key,params){return params?.count!==undefined?`${key}:${params.count}`:key;}";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.endsWith("/i18n") || specifier === "../../../i18n") {
      return { url: I18N_STUB_URL, shortCircuit: true };
    }
    if (
      (specifier.startsWith("./") || specifier.startsWith("../")) &&
      !/\.[a-z0-9]+$/i.test(specifier) &&
      context.parentURL?.startsWith("file:")
    ) {
      const base = new URL(specifier, context.parentURL);
      for (const candidate of [`${base.href}.ts`, `${base.href}/index.ts`]) {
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
});

const {
  changeFrequency,
  createScheduleClock,
  isScheduleIntervalValid,
  validateSchedule,
} = await import("./schedule.ts");

const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;

describe("interval schedule rules", () => {
  it("accepts only intervals that evenly divide an hour or a day", () => {
    for (const [interval, intervalUnit] of [
      [1, "minutes"],
      [2, "minutes"],
      [3, "minutes"],
      [4, "minutes"],
      [5, "minutes"],
      [6, "minutes"],
      [10, "minutes"],
      [12, "minutes"],
      [15, "minutes"],
      [20, "minutes"],
      [30, "minutes"],
      [60, "minutes"],
      [120, "minutes"],
      [1440, "minutes"],
      [1, "hours"],
      [2, "hours"],
      [3, "hours"],
      [4, "hours"],
      [6, "hours"],
      [8, "hours"],
      [12, "hours"],
      [24, "hours"],
      [1, "days"],
    ] as const) {
      assert.equal(
        isScheduleIntervalValid({ kind: "interval", interval, intervalUnit }),
        true,
        `expected ${interval} ${intervalUnit} to be valid`,
      );
      assert.equal(
        validateSchedule(
          { timezone: "UTC", spec: { kind: "interval", interval, intervalUnit } },
          0,
        ),
        "",
      );
    }

    for (const [interval, intervalUnit] of [
      [0, "minutes"],
      [-1, "hours"],
      [1.5, "hours"],
      [7, "minutes"],
      [45, "minutes"],
      [90, "minutes"],
      [1500, "minutes"],
      [5, "hours"],
      [25, "hours"],
      [2, "days"],
      [3, "days"],
      [106751, "days"],
    ] as const) {
      assert.equal(
        isScheduleIntervalValid({ kind: "interval", interval, intervalUnit }),
        false,
        `expected ${interval} ${intervalUnit} to be rejected`,
      );
      assert.equal(
        validateSchedule(
          { timezone: "UTC", spec: { kind: "interval", interval, intervalUnit } },
          0,
        ),
        "automations.schedule.validation.invalidInterval",
      );
    }
  });

  it("defaults fixed interval to a valid sub-day cadence instead of 1 day", () => {
    const next = changeFrequency("interval", { kind: "daily", hour: 9, minute: 0 }, 0);
    assert.deepEqual(next, {
      kind: "interval",
      interval: 30,
      intervalUnit: "minutes",
    });
    assert.equal(isScheduleIntervalValid(next), true);
  });
});

describe("one-time schedule 30-day lead time", () => {
  const now = Date.parse("2026-10-16T10:30:00Z");

  it("rejects one-time schedules more than 30 days ahead and accepts the 30-day boundary", () => {
    assert.equal(
      validateSchedule(
        {
          timezone: "UTC",
          spec: { kind: "once", at: new Date(now + THIRTY_DAYS_MS).toISOString() },
        },
        now,
      ),
      "",
    );
    assert.equal(
      validateSchedule(
        {
          timezone: "UTC",
          spec: { kind: "once", at: new Date(now + THIRTY_DAYS_MS + 1000).toISOString() },
        },
        now,
      ),
      "automations.schedule.validation.onceTooFar",
    );
    assert.equal(
      validateSchedule(
        {
          timezone: "UTC",
          spec: { kind: "once", at: new Date(now - 1000).toISOString() },
        },
        now,
      ),
      "automations.schedule.validation.oncePast",
    );
  });

  it("clamps a selected boundary date to a time within 30 days", () => {
    const clock = createScheduleClock("UTC");
    const picked = clock.onceDateAt("2026-11-15", "2026-10-20T18:00:00Z", now);
    assert.ok(picked, "expected a valid instant on the 30th day");
    assert.equal(clock.dateAt(picked), "2026-11-15");
    assert.ok(picked.getTime() > now);
    assert.ok(picked.getTime() <= now + THIRTY_DAYS_MS);
  });
});
