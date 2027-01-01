import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { describePicture, formatBitrate, pictureRate, TabInfo, videoFacts, type TabInfoMessages } from "./tab-info.ts";

const messages: TabInfoMessages = {
  title: "title", close: "close", auto: "auto", picture: "picture", waiting: "waiting", reason: "reason", size: "size",
  frameRate: "frameRate", bitrate: "bitrate", route: "route", direct: "direct", relayed: "relayed", codec: "codec",
  latency: "latency", loss: "loss", lastImage: "lastImage",
  failures: { unsupported: "unsupported", refused: "refused", timeout: "timeout", network: "network", stopped: "stopped", failed: "failed" },
};

const inbound = { id: "in", type: "inbound-rtp", kind: "video", timestamp: 2_000, framesDecoded: 40, bytesReceived: 250_000, packetsReceived: 199, packetsLost: 1, codecId: "codec" };
const codec = { id: "codec", type: "codec", timestamp: 2_000, mimeType: "video/VP9" };
const pair = { id: "pair", type: "candidate-pair", timestamp: 2_000, nominated: true, state: "succeeded", currentRoundTripTime: 0.0424, localCandidateId: "local", remoteCandidateId: "remote" };
const local = { id: "local", type: "local-candidate", timestamp: 2_000, candidateType: "srflx", protocol: "udp" };
const remote = { id: "remote", type: "remote-candidate", timestamp: 2_000, candidateType: "host", protocol: "udp" };
const transport = { id: "transport", type: "transport", timestamp: 2_000, selectedCandidatePairId: "pair" };

describe("videoFacts", () => {
  it("knows nothing before the video arrives", () => {
    assert.equal(videoFacts([transport, pair, local, remote]), undefined);
  });

  it("follows the pair in use, not another one that works", () => {
    const other = { ...pair, id: "other", currentRoundTripTime: 9 };
    const facts = videoFacts([other, inbound, codec, transport, pair, local, remote])!;
    assert.deepEqual(facts, {
      count: { at: 2_000, frames: 40, bytes: 250_000 },
      codec: "VP9",
      relayed: false,
      protocol: "UDP",
      latency: 42.4,
      loss: 0.005,
    });
  });

  it("finds the pair where the browser does not name it", () => {
    const waiting = { ...pair, id: "waiting", nominated: false, state: "waiting", currentRoundTripTime: undefined };
    assert.equal(videoFacts([waiting, inbound, pair, local, remote])!.latency, 42.4);
  });

  it("takes a relay at either end for one, and tells how this end reaches its own", () => {
    const own = { ...local, candidateType: "relay", relayProtocol: "tls" };
    const mine = videoFacts([inbound, pair, own, remote])!;
    assert.deepEqual([mine.relayed, mine.protocol], [true, "TLS"]);
    assert.equal(videoFacts([inbound, pair, local, { ...remote, candidateType: "relay" }])!.relayed, true);
  });
});

describe("pictureRate", () => {

  it("does not compare across connections", () => {
    const count = { at: 2_000, frames: 1, bytes: 10 };
    assert.equal(pictureRate(count, undefined), undefined);
    assert.equal(pictureRate(count, count), undefined);
    assert.equal(pictureRate(count, { at: 1_000, frames: 100, bytes: 9 }), undefined);
  });

});

describe("describePicture", () => {
  const nothing = { mode: "auto", source: undefined, failure: undefined, width: 0, height: 0, count: undefined } as const;

});

describe("TabInfo", () => {
  it("reads only while it is open on a visible page, and makes no rate across a time out of sight", async (t) => {
    t.mock.timers.enable({ apis: ["setInterval"] });
    let shown: { readonly textContent?: string }[] = [];
    const element = () => ({
      append() {},
      setAttribute() {},
      replaceChildren: (...rows: typeof shown) => (shown = rows),
      dataset: {},
    });
    const page = { visibilityState: "visible", createElement: element };
    Object.defineProperty(globalThis, "document", { configurable: true, value: page });
    try {
      let reads = 0, count = { at: 0, frames: 0, bytes: 0 };
      const info = new TabInfo(element() as never, messages, {
        read: async () => {
          reads += 1;
          return { mode: "auto", source: "video", failure: undefined, width: 0, height: 0, count };
        },
        choose() {},
      });
      /** A second later, with this many frames in all on the connection. */
      const second = async (frames: number): Promise<string[]> => {
        count = { at: count.at + 1_000, frames, bytes: 0 };
        t.mock.timers.tick(1_000);
        await Promise.resolve();
        await Promise.resolve();
        return shown.map(({ textContent }) => textContent ?? "").filter((text) => text.endsWith("fps"));
      };
      info.toggle();
      await Promise.resolve();
      assert.deepEqual(await second(10), ["10 fps"]);
      assert.equal(reads, 2);

      page.visibilityState = "hidden";
      await second(0);
      await second(0);
      assert.equal(reads, 2);

      // Back on a new connection, which already has more frames than the one before had.
      page.visibilityState = "visible";
      assert.deepEqual(await second(30), []);
      assert.deepEqual(await second(50), ["20 fps"]);
      assert.equal(reads, 4);

      info.toggle();
      await second(60);
      assert.equal(reads, 4);
    } finally {
      Reflect.deleteProperty(globalThis, "document");
    }
  });
});
