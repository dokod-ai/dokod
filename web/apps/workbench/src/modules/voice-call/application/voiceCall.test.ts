import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it, mock } from "node:test";
import type { VoiceCallApproval, VoiceCallEvent } from "@dokod/sdk";
import { VoiceCallMicrophoneError, type VoiceCallAudio } from "../ports/voiceCallAudio.ts";
import { VoiceCall, type VoiceCallNotice } from "./voiceCall.ts";

const APPROVAL: VoiceCallApproval = {
  id: "ask", runId: "run", threadId: "voice", title: "Merge?",
  options: [{ optionId: "allow", label: "Allow" }, { optionId: "deny", label: "Deny" }],
};

class Stream {
  readonly sent: unknown[] = [];
  closed = false;
  readonly call: { threadId: string; voice?: string; resumed?: boolean };
  readonly receive: (event: VoiceCallEvent) => void;
  readonly drop: (code: number) => void;
  constructor(
    call: { threadId: string; voice?: string; resumed?: boolean },
    receive: (event: VoiceCallEvent) => void,
    drop: (code: number) => void,
  ) {
    this.call = call;
    this.receive = receive;
    this.drop = drop;
  }
  send(pcm: ArrayBuffer) { this.sent.push(pcm.byteLength); }
  control(control: string) { this.sent.push(control); }
  close() { this.closed = true; }
}

describe("VoiceCall", () => {
  let call: VoiceCall;
  let streams: Stream[];
  let notices: VoiceCallNotice[];
  let audio: { open: boolean; muted: boolean; played: number; left: number };
  let microphone: { hear(): void; lose(): void };
  let openAudio: () => Promise<void>;
  let answer: (optionId: string) => Promise<unknown>;
  let holding: number;
  let settleInMain: (() => void) | undefined;
  let leavePage: () => void;
  let mainId: string;
  let voice: string | null;

  const stream = () => streams.at(-1)!;
  const flush = async () => { for (let turn = 0; turn < 5; turn += 1) await Promise.resolve(); };
  const dial = async () => { call.start(); await flush(); };
  const connect = async () => { await dial(); stream().receive({ type: "ready" }); };
  const lines = () => call.store.captions.map(({ speaker, text }) => `${speaker}: ${text}`);

  beforeEach(() => {
    mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: 1_000 });
    streams = [];
    notices = [];
    audio = { open: false, muted: false, played: 0, left: 0 };
    openAudio = async () => undefined;
    answer = async () => undefined;
    holding = 0;
    settleInMain = undefined;
    mainId = "main";
    voice = null;
    call = new VoiceCall({
      transport: {
        open: (...args) => {
          streams.push(new Stream(...args));
          return stream();
        },
      },
      readVoice: () => voice,
      openAudio: async ({ onHeard, onLost }) => {
        await openAudio();
        audio.open = true;
        microphone = { hear: () => onHeard(new ArrayBuffer(640)), lose: onLost };
        return {
          play: () => { audio.played += 1; audio.left = 1_000; },
          finishAnswer: () => undefined,
          silence: () => { audio.left = 0; },
          remaining: () => audio.left,
          setMuted: (muted) => { audio.muted = muted; },
          close: () => { audio.open = false; },
        } satisfies VoiceCallAudio;
      },
      answerApproval: (_, optionId) => answer(optionId),
      holdMicrophone: () => { holding += 1; return () => { holding -= 1; }; },
      notify: (notice) => { if (notice) notices.push(notice); },
      onPageLeave: (leave) => { leavePage = leave; return () => undefined; },
    });
    call.bindMainConversation(() => ({
      threadId: mainId,
      followInteraction: (_, onSettled) => {
        settleInMain = onSettled;
        return () => { settleInMain = undefined; };
      },
    }));
  });
  afterEach(() => {
    call.dispose();
    mock.timers.reset();
  });

  it("sends the microphone only while the server has the call and the user is not muted", async () => {
    await dial();
    assert.equal(call.store.phase, "connecting");
    assert.deepEqual(stream().call, { threadId: "main", voice: undefined, resumed: false });
    microphone.hear();
    assert.deepEqual(stream().sent, []);
    stream().receive({ type: "ready" });
    assert.equal(call.store.phase, "live");
    assert.equal(call.store.connectedAt, 1_000);
    microphone.hear();
    call.toggleMuted();
    microphone.hear();
    assert.deepEqual(stream().sent, [640, "mute"]);
    assert.equal(audio.muted, true);
    call.toggleMuted();
    microphone.hear();
    assert.deepEqual(stream().sent.slice(2), ["unmute", 640]);
  });

  it("does not dial without a main conversation or a microphone", async () => {
    mainId = "";
    await dial();
    mainId = "main";
    openAudio = () => Promise.reject(new VoiceCallMicrophoneError("microphone-denied"));
    await dial();
    assert.deepEqual(notices, ["no-conversation", "microphone-denied"]);
    assert.equal(streams.length, 0);
    assert.equal(call.store.active, false);
    assert.equal(holding, 0);
  });

  it("closes a microphone that opens after the call was hung up", async () => {
    let opened!: () => void;
    openAudio = () => new Promise((resolve) => { opened = resolve; });
    await dial();
    call.hangUp();
    opened();
    await flush();
    assert.equal(audio.open, false);
    assert.equal(streams.length, 0);
  });

  it("gives up on a call that is not taken in time", async () => {
    await dial();
    mock.timers.tick(15_000);
    assert.equal(stream().closed, true);
    assert.equal(call.store.active, false);
    assert.equal(audio.open, false);
    assert.deepEqual(notices, ["not-connected"]);
  });

  it("says why the server refused the call", async () => {
    await dial();
    stream().receive({ type: "error", code: "NOT_FOUND" });
    await dial();
    stream().receive({ type: "error", code: "UNAVAILABLE" });
    await connect();
    stream().receive({ type: "error", code: "UNAVAILABLE" });
    assert.deepEqual(notices, ["no-conversation", "not-connected", "interrupted"]);
    mock.timers.tick(60_000);
    assert.equal(streams.length, 3);
  });

  it("speaks until the last of the answer was heard", async () => {
    await connect();
    stream().receive({ type: "text.done", text: "a long answer that takes a while to say", pending: 0 });
    stream().receive({ type: "audio", pcm: new ArrayBuffer(2) });
    stream().receive({ type: "audio.done" });
    mock.timers.tick(900);
    assert.equal(call.store.speaking, true);
    assert.notDeepEqual(lines(), ["doko: a long answer that takes a while to say"]);
    mock.timers.tick(100);
    assert.equal(call.store.speaking, false);
    assert.deepEqual(lines(), ["doko: a long answer that takes a while to say"]);
  });

  it("falls silent when the user talks over doko", async () => {
    await connect();
    stream().receive({ type: "text.done", text: "a long answer that takes a while to say", pending: 0 });
    stream().receive({ type: "audio", pcm: new ArrayBuffer(2) });
    mock.timers.tick(400);
    stream().receive({ type: "speech.started" });
    assert.equal(call.store.speaking, false);
    assert.equal(audio.left, 0);
    const [said] = lines();
    stream().receive({ type: "transcript", text: "Wait.", pending: 0 });
    mock.timers.tick(5_000);
    assert.deepEqual(lines(), [said, "user: Wait."]);
  });

  it("dials again when the connection breaks and goes on where it was", async () => {
    voice = "tim";
    await connect();
    stream().receive({ type: "transcript", text: "Merge it.", pending: 1 });
    stream().receive({ type: "main.approval", text: "Merge?", approval: APPROVAL });
    call.toggleMuted();
    voice = "dacey";
    stream().receive({ type: "transcript.partial", text: "And" });
    stream().drop(1006);
    assert.equal(call.store.phase, "reconnecting");
    assert.equal(call.store.connectedAt, 1_000);
    assert.equal(call.store.approval?.id, "ask");
    assert.equal(call.store.working, false);
    mock.timers.tick(600);
    assert.deepEqual(stream().call, { threadId: "main", voice: "tim", resumed: true });
    stream().receive({ type: "ready" });
    assert.equal(call.store.phase, "live");
    assert.deepEqual(stream().sent, ["mute"]);
    // The new connection counts its own requests, so its first count settles nothing.
    stream().receive({ type: "main.pending", pending: 0 });
    assert.equal(call.store.approval?.id, "ask");
    assert.deepEqual(notices, []);
  });

  it("ends after too many breaks in a row, or when the server ended the call", async () => {
    await connect();
    for (let attempt = 0; attempt < 4; attempt += 1) {
      stream().drop(1006);
      mock.timers.tick(3_000);
    }
    assert.equal(streams.length, 4);
    assert.deepEqual(notices, ["interrupted"]);
    assert.equal(call.store.active, false);

    await connect();
    stream().drop(1001);
    assert.deepEqual(notices, ["interrupted", "interrupted"]);
    mock.timers.tick(10_000);
    assert.equal(streams.length, 5);
  });

  it("answers an approval once and keeps it when that failed", async () => {
    await connect();
    const picked: string[] = [];
    let fail!: () => void;
    answer = (optionId) => {
      picked.push(optionId);
      return new Promise((_, reject) => { fail = () => reject(new Error()); });
    };
    stream().receive({ type: "main.approval", text: "Merge?", approval: APPROVAL });
    call.answer("allow");
    call.answer("deny");
    assert.equal(call.store.answering, true);
    fail();
    await flush();
    assert.deepEqual(picked, ["allow"]);
    assert.deepEqual(notices, ["answer-failed"]);
    assert.equal(call.store.approval?.id, "ask");
    assert.equal(call.store.answering, false);
    answer = async () => undefined;
    call.answer("allow");
    await flush();
    assert.equal(call.store.approval, null);
  });

  it("takes the approval away wherever it was settled", async () => {
    await connect();
    const settle: (() => void)[] = [
      () => settleInMain!(),
      () => stream().receive({ type: "approval.submitted", text: "OK" }),
      () => stream().receive({ type: "main.settled", pending: 0 }),
      () => stream().receive({ type: "text.done", text: "Merged", pending: 0 }),
      () => call.hangUp(),
    ];
    for (const by of settle) {
      stream().receive({ type: "main.pending", pending: 1 });
      stream().receive({ type: "main.approval", text: "Merge?", approval: APPROVAL });
      assert.equal(call.store.approval?.id, "ask");
      by();
      assert.equal(call.store.approval, null);
      assert.equal(settleInMain, undefined);
    }
  });

  it("waits for the last sentence after hanging up, but not when the page goes away", async () => {
    await connect();
    stream().receive({ type: "speech.started" });
    call.hangUp();
    assert.equal(call.store.active, false);
    assert.equal(audio.open, false);
    assert.equal(holding, 0);
    assert.deepEqual([stream().sent, stream().closed], [["commit"], false]);
    stream().receive({ type: "transcript", text: "Bye", pending: 0 });
    assert.equal(stream().closed, true);
    assert.deepEqual(lines(), []);

    await connect();
    stream().receive({ type: "speech.started" });
    call.hangUp();
    mock.timers.tick(4_000);
    assert.equal(stream().closed, true);

    await connect();
    stream().receive({ type: "speech.started" });
    leavePage();
    assert.equal(stream().closed, true);
  });

  it("hangs up when the microphone is gone for good", async () => {
    await connect();
    microphone.lose();
    assert.equal(call.store.active, false);
    assert.equal(stream().closed, true);
    assert.deepEqual(notices, ["microphone-failed"]);
  });
});
