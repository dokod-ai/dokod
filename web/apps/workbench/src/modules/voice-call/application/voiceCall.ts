import type {
  VoiceCallApproval,
  VoiceCallEvent,
  VoiceCallStream,
  VoiceCallTransport,
} from "@dokod/sdk";
import { proxy } from "valtio/vanilla";
import type { IVoiceCall, VoiceCallMainConversation, VoiceCallView } from "../contract";
import { CaptionTrack } from "../domain/captionTrack.ts";
import {
  VoiceCallMicrophoneError,
  type OpenVoiceCallAudio,
  type VoiceCallAudio,
  type VoiceCallMicrophoneFailure,
} from "../ports/voiceCallAudio.ts";

const CONNECT_MS = 15_000;
const REDIAL_DELAYS_MS = [600, 1_500, 3_000];
/** After this long on the line, a broken connection is a new problem and gets all its redials. */
const STABLE_MS = 30_000;
/** How long a hang-up waits for the transcript of the sentence it cut off. */
const LAST_WORDS_MS = 4_000;
const CAPTION_MS = 80;
/** The server ended the call or refused it, so dialing again gets the same answer. */
const FINAL_CLOSE_CODES = new Set([1000, 1001, 1008]);

export type VoiceCallNotice =
  | VoiceCallMicrophoneFailure
  | "no-conversation"
  | "not-connected"
  | "interrupted"
  | "unavailable"
  | "answer-failed";

interface VoiceCallDeps {
  readonly transport: VoiceCallTransport;
  readonly openAudio: OpenVoiceCallAudio;
  /** The voice the user picked for doko, or null for the server's own. */
  readVoice(): string | null;
  answerApproval(approval: VoiceCallApproval, optionId: string, signal: AbortSignal): Promise<unknown>;
  /** Takes the microphone from voice input until the returned function is called. */
  holdMicrophone(): () => void;
  /** Shows one notice in place of the last; null takes that away. */
  notify(notice: VoiceCallNotice | null): void;
  /** Calls `leave` when the page or its window is closed, or the page is reloaded, until the returned function is called. */
  onPageLeave(leave: () => void): () => void;
}

/** One call, from dialing until it is hung up. */
interface Call {
  readonly main: VoiceCallMainConversation;
  /** Stays the same when the call is dialed again. */
  readonly voice: string | null;
  readonly opening: AbortController;
  readonly captions: CaptionTrack;
  readonly releaseMicrophone: () => void;
  audio: VoiceCallAudio | null;
  stream: VoiceCallStream | null;
  /** When the connection was last taken up; zero until the first time. */
  liveSince: number;
  redials: number;
  /** Requests handed to main that are not finished yet. */
  pending: number;
  /** The user is in the middle of a sentence. */
  midSentence: boolean;
  /** Runs out when connecting takes too long, or when it is time to dial again. */
  dialTimer?: ReturnType<typeof setTimeout>;
  quietTimer?: ReturnType<typeof setTimeout>;
  captionTimer?: ReturnType<typeof setInterval>;
  unfollowApproval?: () => void;
}

const NO_CALL: VoiceCallView = {
  entryPointed: false,
  audible: false,
  active: false,
  phase: "connecting",
  connectedAt: null,
  speaking: false,
  working: false,
  muted: false,
  captions: [],
  approval: null,
  answering: false,
};

/** Lives with the account, so a call goes on across pages and ends on sign-out or reload. */
export class VoiceCall implements IVoiceCall {
  declare readonly _serviceBrand: undefined;
  readonly store = proxy<VoiceCallView>({ ...NO_CALL });
  private readonly lifetime = new AbortController();
  private call: Call | null = null;
  /** A call that was hung up and still waits for the last words said in it. */
  private leaving: { readonly call: Call; close(): void } | null = null;
  private readMain: () => VoiceCallMainConversation | null = () => null;

  private readonly deps: VoiceCallDeps;
  private readonly releasePage: () => void;

  constructor(deps: VoiceCallDeps) {
    this.deps = deps;
    // The microphone is never left open out of sight.
    this.releasePage = deps.onPageLeave(() => this.leave());
  }

  bindMainConversation(read: () => VoiceCallMainConversation | null): () => void {
    this.readMain = read;
    return () => {
      if (this.readMain === read) this.readMain = () => null;
    };
  }

  pointAtEntry(pointed: boolean): void {
    this.store.entryPointed = pointed && !this.store.active;
  }

  start(): void {
    if (this.call || this.lifetime.signal.aborted) return;
    const main = this.readMain();
    if (!main?.threadId) {
      this.deps.notify(main ? "no-conversation" : "not-connected");
      return;
    }
    this.leaving?.close();
    this.deps.notify(null);
    const call: Call = {
      main,
      voice: this.deps.readVoice(),
      opening: new AbortController(),
      captions: new CaptionTrack(),
      releaseMicrophone: this.deps.holdMicrophone(),
      audio: null,
      stream: null,
      liveSince: 0,
      redials: 0,
      pending: 0,
      midSentence: false,
    };
    this.call = call;
    // The button is gone, and with it any word of the pointer leaving it.
    Object.assign(this.store, NO_CALL, { active: true });
    void this.open(call);
  }

  toggleMuted(): void {
    const { call, store } = this;
    if (!call) return;
    store.muted = !store.muted;
    store.audible = false;
    call.audio?.setMuted(store.muted);
    if (store.phase === "live") call.stream?.control(store.muted ? "mute" : "unmute");
    if (store.muted && !store.speaking) {
      call.captions.clear();
      this.showCaptions(call);
    }
  }

  answer(optionId: string): void {
    const { approval, answering } = this.store;
    if (!approval || answering) return;
    this.store.answering = true;
    this.deps.notify(null);
    // It may have been settled by voice or in the main conversation while the answer was on its way.
    const waiting = () => this.store.approval?.id === approval.id;
    // The answer counts even when the call is hung up meanwhile.
    void this.deps.answerApproval({ ...approval }, optionId, this.lifetime.signal).then(
      () => {
        if (waiting()) this.showApproval(null);
      },
      () => {
        if (!waiting()) return;
        this.store.answering = false;
        this.deps.notify("answer-failed");
      },
    );
  }

  hangUp(): void {
    const call = this.end();
    if (!call?.stream) return;
    const { stream } = call;
    if (!call.midSentence) {
      stream.close();
      return;
    }
    // The sentence being said still belongs to the call, and doko may have to act on it.
    stream.control("commit");
    const close = () => {
      clearTimeout(timer);
      this.leaving = null;
      stream.close();
    };
    const timer = setTimeout(close, LAST_WORDS_MS);
    this.leaving = { call, close };
  }

  dispose(): void {
    this.releasePage();
    this.leave();
    this.lifetime.abort();
  }

  /** Hangs up without waiting for the last words. */
  private leave(): void {
    this.hangUp();
    this.leaving?.close();
  }

  private async open(call: Call): Promise<void> {
    let audio: VoiceCallAudio;
    try {
      audio = await this.deps.openAudio(
        {
          onActivity: (audible) => {
            if (this.call === call && this.store.phase === "live" && !this.store.muted) {
              this.store.audible = audible;
            }
          },
          onHeard: (pcm) => {
            if (this.call === call && this.store.phase === "live" && !this.store.muted) call.stream?.send(pcm);
          },
          onLost: () => {
            if (this.call === call) this.fail("microphone-failed");
          },
        },
        call.opening.signal,
      );
    } catch (error) {
      if (this.call === call) {
        this.fail(error instanceof VoiceCallMicrophoneError ? error.reason : "microphone-failed");
      }
      return;
    }
    if (this.call !== call) {
      audio.close();
      return;
    }
    call.audio = audio;
    audio.setMuted(this.store.muted);
    this.connect(call);
  }

  private connect(call: Call): void {
    call.dialTimer = setTimeout(() => {
      call.stream?.close();
      this.dropped(call);
    }, CONNECT_MS);
    call.stream = this.deps.transport.open(
      { threadId: call.main.threadId, voice: call.voice ?? undefined, resumed: call.liveSince > 0 },
      (event) => this.receive(call, event),
      (code) => {
        if (this.leaving?.call === call) this.leaving.close();
        else this.dropped(call, code);
      },
    );
  }

  /** The connection is gone. Most breaks are a few seconds of changing networks. */
  private dropped(call: Call, code?: number): void {
    if (this.call !== call) return;
    clearTimeout(call.dialTimer);
    call.stream = null;
    if (!call.liveSince) {
      this.fail("not-connected");
      return;
    }
    if (this.store.phase === "live" && Date.now() - call.liveSince >= STABLE_MS) call.redials = 0;
    const delay = REDIAL_DELAYS_MS[call.redials];
    if (delay === undefined || (code !== undefined && FINAL_CLOSE_CODES.has(code))) {
      this.fail("interrupted");
      return;
    }
    call.redials += 1;
    // The next connection repeats nothing of this one, except for a request that main still waits on:
    // its approval stays.
    call.pending = 0;
    call.midSentence = false;
    call.captions.interrupt();
    this.quiet(call);
    this.showCaptions(call);
    Object.assign(this.store, { phase: "reconnecting", working: false });
    call.dialTimer = setTimeout(() => this.connect(call), delay);
  }

  private receive(call: Call, event: VoiceCallEvent): void {
    if (this.call !== call) {
      if (event.type === "transcript" && this.leaving?.call === call) this.leaving.close();
      return;
    }
    const { captions } = call;
    switch (event.type) {
      case "ready":
        clearTimeout(call.dialTimer);
        call.liveSince = Date.now();
        this.store.phase = "live";
        this.store.connectedAt ??= call.liveSince;
        // Every connection starts unmuted.
        if (this.store.muted) call.stream?.control("mute");
        return;
      case "error":
        this.fail(call.liveSince ? "interrupted" : event.code === "NOT_FOUND" ? "no-conversation" : "not-connected");
        return;
      case "audio":
        clearTimeout(call.quietTimer);
        call.audio?.play(event.pcm);
        this.store.speaking = true;
        return;
      case "audio.done": {
        call.audio?.finishAnswer();
        clearTimeout(call.quietTimer);
        call.quietTimer = setTimeout(() => {
          this.store.speaking = false;
          captions.showAll();
          this.showCaptions(call);
        }, call.audio?.remaining() ?? 0);
        return;
      }
      case "speech.started":
        call.midSentence = true;
        // The caller talks over doko.
        if (this.store.speaking) captions.cutOff();
        this.quiet(call);
        break;
      case "canceled":
        captions.cutOff();
        this.quiet(call);
        break;
      case "transcript.partial":
        call.midSentence = true;
        captions.hear(event.text, false);
        break;
      case "transcript":
        call.midSentence = false;
        captions.hear(event.text, true);
        this.count(call, event.pending);
        break;
      case "text.delta":
        captions.say(event.text);
        break;
      case "text.done":
        captions.finishSaying(event.text);
        this.count(call, event.pending);
        break;
      case "main.pending":
        this.count(call, event.pending);
        return;
      case "main.settled":
        this.count(call, event.pending);
        this.showApproval(null);
        return;
      case "main.unavailable":
        this.count(call, event.pending);
        this.deps.notify("unavailable");
        return;
      case "main.approval":
        captions.finishSaying(event.text);
        this.showApproval(event.approval ?? null);
        break;
      case "approval.submitted":
        this.showApproval(null);
        captions.finishSaying(event.text);
        break;
      case "approval.not_submitted":
      case "approval.unconfirmed":
        // Main may still be waiting, so the request stays.
        captions.finishSaying(event.text);
        break;
    }
    this.showCaptions(call);
  }

  /** Requests are read in order, so one fewer means that the one that asked for approval is finished. */
  private count(call: Call, pending: number): void {
    if (pending < call.pending) this.showApproval(null);
    call.pending = pending;
    this.store.working = pending > 0;
  }

  private quiet(call: Call): void {
    clearTimeout(call.quietTimer);
    this.store.audible = false;
    call.audio?.silence();
    this.store.speaking = false;
  }

  private showCaptions(call: Call): void {
    this.store.captions = call.captions.lines;
    if (!call.captions.pending) {
      clearInterval(call.captionTimer);
      call.captionTimer = undefined;
      return;
    }
    if (call.captionTimer !== undefined) return;
    // Out of sight the browser slows timers down, but doko talks on.
    let last = Date.now();
    call.captionTimer = setInterval(() => {
      const now = Date.now();
      if (call.captions.advance(now - last)) this.showCaptions(call);
      last = now;
    }, CAPTION_MS);
  }

  private showApproval(approval: VoiceCallApproval | null): void {
    const { call } = this;
    call?.unfollowApproval?.();
    if (call) call.unfollowApproval = undefined;
    this.store.approval = approval;
    this.store.answering = false;
    if (!call || !approval) return;
    call.unfollowApproval = call.main.followInteraction(approval.id, () => {
      if (this.store.approval?.id === approval.id) this.showApproval(null);
    });
  }

  private fail(notice: VoiceCallNotice): void {
    this.end()?.stream?.close();
    this.deps.notify(notice);
  }

  /** Takes the call down, all but its connection. */
  private end(): Call | null {
    const { call } = this;
    if (!call) return null;
    this.call = null;
    call.opening.abort();
    call.unfollowApproval?.();
    clearTimeout(call.dialTimer);
    clearTimeout(call.quietTimer);
    clearInterval(call.captionTimer);
    call.audio?.close();
    call.releaseMicrophone();
    Object.assign(this.store, NO_CALL);
    return call;
  }
}
