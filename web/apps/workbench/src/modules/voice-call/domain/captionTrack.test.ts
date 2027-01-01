import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { CaptionTrack } from "./captionTrack.ts";

const shown = (track: CaptionTrack) => track.lines.map(({ speaker, text }) => `${speaker}: ${text}`);

describe("CaptionTrack", () => {
  it("grows doko's line at the pace of speech, however its text arrives", () => {
    const track = new CaptionTrack();
    track.say("好，");
    track.say("我去看看。");
    track.finishSaying("好，我去看看。");
    assert.deepEqual(shown(track), []);
    track.advance(500);
    const early = track.lines[0]!;
    assert.ok(early.text.length > 0 && early.text.length < 7);
    assert.ok("好，我去看看。".startsWith(early.text));
    track.advance(10_000);
    assert.deepEqual(shown(track), ["doko: 好，我去看看。"]);
    assert.equal(track.lines[0]!.id, early.id);
    assert.equal(track.pending, false);
  });

  it("keeps answers that follow each other on one line, apart where the script has spaces", () => {
    const track = new CaptionTrack();
    track.finishSaying("Done.");
    track.finishSaying("Anything else?");
    track.showAll();
    track.finishSaying("好。");
    track.finishSaying("还有吗？");
    track.showAll();
    assert.deepEqual(shown(track), ["doko: Done. Anything else? 好。还有吗？"]);
  });

  it("replaces the user's sentence until it is final", () => {
    const track = new CaptionTrack();
    track.hear("帮我", false);
    track.hear("帮我看看", false);
    // doko may start to answer before the final transcript is here.
    track.finishSaying("好。");
    track.showAll();
    track.hear("帮我看看 PR。", true);
    track.hear("谢谢", true);
    assert.deepEqual(shown(track), ["user: 帮我看看 PR。", "doko: 好。", "user: 谢谢"]);
  });

  it("shows nothing for noise that was no speech", () => {
    const track = new CaptionTrack();
    track.hear(" ", true);
    track.hear("嗯", false);
    track.hear("", true);
    assert.deepEqual(shown(track), []);
  });

  it("shows no more than doko got to say", () => {
    const track = new CaptionTrack();
    track.finishSaying("one two three four five six");
    track.advance(500);
    track.cutOff();
    const [said] = shown(track);
    track.showAll();
    assert.deepEqual(shown(track), [said]);
    assert.ok(!said!.includes("six"));
  });

  it("leaves out the whole text of an answer that was cut off", () => {
    const track = new CaptionTrack();
    track.say("Let me ");
    track.cutOff();
    track.finishSaying("Let me explain.");
    track.finishSaying("Go ahead.");
    track.showAll();
    assert.deepEqual(shown(track), ["doko: Go ahead."]);
  });

  it("drops the oldest lines", () => {
    const track = new CaptionTrack();
    for (let index = 0; index < 30; index += 1) track.hear(`line ${index}`, true);
    assert.ok(track.lines.length < 30);
    assert.equal(track.lines.at(-1)!.text, "line 29");
  });
});
