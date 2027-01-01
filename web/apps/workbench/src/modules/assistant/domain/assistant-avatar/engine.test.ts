import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { describe, it } from "node:test";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (
      (specifier.startsWith("./") || specifier.startsWith("../")) &&
      !/\.[a-z0-9]+$/i.test(specifier) &&
      context.parentURL?.startsWith("file:")
    ) {
      const base = new URL(specifier, context.parentURL);
      for (const candidate of [`${base.href}.ts`, `${base.href}/index.ts`]) {
        if (existsSync(fileURLToPath(candidate))) {
          return { url: pathToFileURL(fileURLToPath(candidate)).href, shortCircuit: true };
        }
      }
    }
    return nextResolve(specifier, context);
  },
});

const {
  AVATAR_COLORS,
  DEFAULT_AVATAR_COLOR,
  renderStaticAssistantSvgDataUrl,
  sampleStaticAssistantFrame,
} = await import("./index.ts");
const { CAT_HEAD_PATH, computeShortTailSpine } = await import("./catGeometry.ts");
const {
  CAT_ACTIVITY_PLAYLISTS,
  CURATED_CAT_MOTIONS,
  CatAvatarDirector,
  sampleStaticCatPose,
} = await import("./catChoreography.ts");

describe("assistant cat avatar engine", () => {
  it("renders the locked British Shorthair silhouette with two centered eyes for front and 3/4 static frames", () => {
    const frontFrame = sampleStaticAssistantFrame({ frontFacing: true });
    assert.equal(frontFrame.bodyPath, CAT_HEAD_PATH);
    assert.ok(frontFrame.bodyPath.startsWith("M"));
    assert.ok(frontFrame.bodyPath.endsWith("Z"));
    assert.equal(frontFrame.bodyAlpha, 1);
    assert.equal(frontFrame.eyes.length, 2);

    // Non-frontFacing 3/4 gaze (used by GuestConversation & fallback <img>) must stay centered on the cat face
    const restFrame = sampleStaticAssistantFrame({ frontFacing: false });
    assert.equal(restFrame.bodyPath, CAT_HEAD_PATH);
    for (const eye of restFrame.eyes) {
      const m = /matrix\([^ ]+ [^ ]+ [^ ]+ [^ ]+ ([^ ]+) ([^)]+)\)/.exec(eye.matrix);
      assert.ok(m, `unexpected eye matrix ${eye.matrix}`);
      const ey = Number(m[2]);
      assert.ok(Math.abs(ey) < 18, `expected 3/4 cat eye centered vertically, got y=${ey}`);
    }

    // Standalone SVG data URLs use a circular-safe viewBox (>= 124) so ear tips (r ~120.2) never clip in 50% circles
    const decoded = decodeURIComponent(
      renderStaticAssistantSvgDataUrl({ colorId: "sky", frontFacing: false }).slice(
        "data:image/svg+xml;charset=utf-8,".length,
      ),
    );
    assert.ok(decoded.includes('viewBox="-124 -124 248 248"'), `expected circular-safe viewBox in ${decoded.slice(0, 120)}`);
  });

  it("computes the 18-bone short-tail spine cleanly behind the left cheek", () => {
    const spine = computeShortTailSpine({
      time: 1.2,
      rise: 0,
      beat: 0,
      listen: 0,
      asleep: 0,
      smile: 0,
      doneTime: 5,
    });
    assert.equal(spine.steps, 18);
    assert.equal(spine.pts.length, 19 * 3);
    // Root starts tucked behind the British Shorthair left cheek (-64, 50)
    assert.equal(spine.pts[0], -64);
    assert.equal(spine.pts[1], 50);
    // Tip clears outward past the cheek edge
    const tipX = spine.pts[18 * 3]!;
    assert.ok(tipX < -111, `expected short tail tip to clear cheek, got x=${tipX}`);
  });

  it("rotates exclusively across the 26 curated motions based on live assistant activity", () => {
    assert.equal(CURATED_CAT_MOTIONS.length, 26);
    const allowed = new Set<string>(CURATED_CAT_MOTIONS);

    const staticPose = sampleStaticCatPose({ frontFacing: true });
    assert.equal(staticPose.rise, 0);
    assert.equal(staticPose.motionId, "cat-idle");

    const director = new CatAvatarDirector({
      activity: "working",
      ambientCycle: "hero",
      cycleSeed: "test-seed",
    });

    // Advance 1.5s in working state -> laptop rises, opens, and paws begin typing
    for (let i = 0; i < 90; i += 1) {
      director.step(1 / 60);
    }
    const workingPose = director.sample();
    assert.ok(workingPose.rise > 0.95, `expected laptop risen, got ${workingPose.rise}`);
    assert.ok(workingPose.open > 0.95, `expected lid open, got ${workingPose.open}`);
    assert.ok(workingPose.hand > 0.9, `expected paws typing, got ${workingPose.hand}`);
    assert.ok(allowed.has(workingPose.motionId));

    // Switch to done -> laptop smoothly closes and enters celebratory finish
    director.configure({ activity: "done", ambientCycle: "hero" });
    for (let i = 0; i < 60; i += 1) {
      director.step(1 / 60);
    }
    const donePose = director.sample();
    assert.ok(donePose.rise < 0.05, `expected laptop closed on done, got ${donePose.rise}`);
    assert.ok(allowed.has(donePose.motionId));

    // Switch to waiting -> listens attentively without laptop
    director.configure({ activity: "waiting", ambientCycle: "hero" });
    for (let i = 0; i < 45; i += 1) {
      director.step(1 / 60);
    }
    const waitingPose = director.sample();
    assert.ok(waitingPose.listen > 0.8, `expected attentive listening, got ${waitingPose.listen}`);
    assert.ok(allowed.has(waitingPose.motionId));

    // Switch to idle hero ambient rotation and verify every sampled motion stays inside the 26 curated set
    director.configure({ activity: "idle", ambientCycle: "hero" });
    const seen = new Set<string>();
    for (let i = 0; i < 600; i += 1) {
      director.step(0.05);
      const sampled = director.sample();
      assert.ok(allowed.has(sampled.motionId), `unexpected motion ${sampled.motionId}`);
      seen.add(sampled.motionId);
    }
    assert.ok(seen.size >= 3, `expected idle ambient rotation to cycle motions, saw ${[...seen].join(",")}`);

    // Click reactions stay strictly within curated motions
    for (let k = 0; k < 6; k += 1) {
      director.triggerClickReaction();
      director.step(0.05);
      assert.ok(allowed.has(director.sample().motionId));
    }

    // Every active conversation/task state keeps the ultrabook continuously raised while rotating expressions
    const activeDeskActivities = [
      "thinking",
      "planning",
      "searching",
      "working",
      "executing",
      "editing",
      "creating",
      "orchestrating",
      "responding",
    ] as const;
    for (const act of activeDeskActivities) {
      assert.equal(CAT_ACTIVITY_PLAYLISTS[act].keepLaptopUp, true, `expected laptop up during ${act}`);
      const d = new CatAvatarDirector({ activity: act, ambientCycle: "hero", cycleSeed: act });
      for (let i = 0; i < 60; i += 1) d.step(1 / 60);
      const expressions = new Set<string>();
      for (let i = 0; i < 360; i += 1) {
        d.step(0.05);
        const sampled = d.sample();
        assert.ok(sampled.rise > 0.95, `laptop dropped during ${act} at motion ${sampled.motionId}`);
        assert.ok(sampled.open > 0.95, `lid closed during ${act} at motion ${sampled.motionId}`);
        assert.ok(sampled.hand > 0.9, `paws disappeared during ${act} at motion ${sampled.motionId}`);
        assert.ok(allowed.has(sampled.motionId));
        expressions.add(sampled.motionId);
      }
      assert.ok(
        expressions.size >= 3,
        `expected rich expression rotation while typing during ${act}, saw ${[...expressions].join(",")}`,
      );
    }

    // Rapid desk activity switches (thinking -> working -> editing -> responding) never drop laptop or lock to cat-work
    const switchDir = new CatAvatarDirector({ activity: "thinking", ambientCycle: "hero", cycleSeed: "rapid" });
    for (let i = 0; i < 60; i += 1) switchDir.step(1 / 60);
    const seenAcrossSwitches = new Set<string>();
    const phaseSeq = ["thinking", "searching", "working", "editing", "responding", "orchestrating"] as const;
    for (let step = 0; step < 300; step += 1) {
      if (step % 35 === 0) {
        switchDir.configure({ activity: phaseSeq[(step / 35) % phaseSeq.length]!, ambientCycle: "hero" });
      }
      switchDir.step(0.05);
      const sampled = switchDir.sample();
      assert.ok(sampled.rise > 0.95, `laptop dropped during rapid switch at step ${step}`);
      seenAcrossSwitches.add(sampled.motionId);
    }
    assert.ok(
      seenAcrossSwitches.size >= 3,
      `expected expressions to flow across rapid tool switches, saw ${[...seenAcrossSwitches].join(",")}`,
    );

    // Every activity playlist lead and rotation entry belongs to the 26 curated motions
    for (const [act, playlist] of Object.entries(CAT_ACTIVITY_PLAYLISTS)) {
      assert.ok(allowed.has(playlist.lead), `invalid lead for ${act}: ${playlist.lead}`);
      for (const item of playlist.rotation) {
        assert.ok(allowed.has(item), `invalid rotation item for ${act}: ${item}`);
      }
    }

    // Idle ambient rotation never raises the laptop
    const idleCheck = new CatAvatarDirector({ activity: "idle", ambientCycle: "hero", cycleSeed: "idle-clean" });
    for (let i = 0; i < 600; i += 1) {
      idleCheck.step(0.05);
      const sampled = idleCheck.sample();
      assert.equal(sampled.rise, 0, `unexpected laptop rise during idle at motion ${sampled.motionId}`);
      assert.equal(sampled.hand, 0, `unexpected typing paws during idle at motion ${sampled.motionId}`);
      assert.notEqual(sampled.motionId, "cat-work");
    }

    // Transitioning out of desk work (`orchestrating -> done -> idle` and `orchestrating -> idle`)
    // cleanly stows the laptop back to zero and keeps it stowed while idle
    for (const viaDone of [true, false]) {
      const exitDir = new CatAvatarDirector({ activity: "orchestrating", ambientCycle: "hero", cycleSeed: `exit-${viaDone}` });
      for (let i = 0; i < 60; i += 1) exitDir.step(1 / 60);
      assert.ok(exitDir.sample().rise > 0.95);
      if (viaDone) {
        exitDir.configure({ activity: "done", ambientCycle: "hero" });
        for (let i = 0; i < 60; i += 1) exitDir.step(1 / 60);
        assert.equal(exitDir.sample().rise, 0, "expected laptop stowed during done");
        assert.equal(exitDir.sample().hand, 0, "expected hands stowed during done");
      }
      exitDir.configure({ activity: "idle", ambientCycle: "hero" });
      for (let i = 0; i < 120; i += 1) exitDir.step(1 / 60);
      const settled = exitDir.sample();
      assert.equal(settled.rise, 0, "expected laptop fully stowed in idle");
      assert.equal(settled.open, 0, "expected lid fully closed in idle");
      assert.equal(settled.hand, 0, "expected typing paws hidden in idle");
      assert.notEqual(settled.motionId, "cat-work");
    }
  });

  it("renders static SVG data URLs for all 6 retained colors and falls back safely on removed IDs", () => {
    assert.equal(DEFAULT_AVATAR_COLOR, "ink");
    assert.equal(AVATAR_COLORS[0]?.id, "ink");
    const defaultSvg = renderStaticAssistantSvgDataUrl({
      colorId: DEFAULT_AVATAR_COLOR,
      frontFacing: true,
      darkTheme: false,
    });
    assert.ok(defaultSvg.startsWith("data:image/svg+xml;charset=utf-8,"));
    assert.equal(
      renderStaticAssistantSvgDataUrl({ frontFacing: true, darkTheme: false }),
      defaultSvg,
    );
    assert.equal(
      renderStaticAssistantSvgDataUrl({ frontFacing: true, darkTheme: true }),
      renderStaticAssistantSvgDataUrl({ colorId: "ink", frontFacing: true, darkTheme: true }),
    );

    for (const color of AVATAR_COLORS) {
      const url = renderStaticAssistantSvgDataUrl({
        colorId: color.id,
        frontFacing: true,
        darkTheme: false,
      });
      assert.ok(url.startsWith("data:image/svg+xml;charset=utf-8,"));
      const decoded = decodeURIComponent(url.slice("data:image/svg+xml;charset=utf-8,".length));
      assert.ok(decoded.includes("<svg "));
      assert.ok(decoded.includes("</svg>"));
    }

    // Removed/unknown color IDs fall back silently to the default circular orb
    for (const removedId of ["mint", "ocean", "obsidian", "nonexistent"]) {
      const fallbackUrl = renderStaticAssistantSvgDataUrl({
        colorId: removedId,
        frontFacing: true,
        darkTheme: false,
      });
      assert.equal(fallbackUrl, defaultSvg);
    }

    // Adaptive monochrome ink color switches fill between light and dark themes
    const inkLight = decodeURIComponent(
      renderStaticAssistantSvgDataUrl({ colorId: "ink", darkTheme: false }),
    );
    const inkDark = decodeURIComponent(
      renderStaticAssistantSvgDataUrl({ colorId: "ink", darkTheme: true }),
    );
    assert.notEqual(inkLight, inkDark);
  });
});
