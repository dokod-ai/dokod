import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { BrowserLiveConnection } from "@dokod/sdk/browser-live";
import { receiveTabVideo, resolveFrameRatio } from "./tab-video.ts";

describe("resolveFrameRatio", () => {

});

describe("receiveTabVideo protocol compatibility", () => {
  class FakePeerConnection {
    static instances: FakePeerConnection[] = [];
    connectionState = "new";
    iceGatheringState = "new";
    localDescription: { type: string; sdp: string } | null = null;
    ontrack: ((event: unknown) => void) | null = null;
    onicecandidate: ((event: { candidate: { candidate: string; sdpMid: string | null; sdpMLineIndex: number | null } | null }) => void) | null = null;
    onicegatheringstatechange: (() => void) | null = null;
    onconnectionstatechange: (() => void) | null = null;
    readonly config: RTCConfiguration;
    constructor(config: RTCConfiguration) {
      this.config = config;
      FakePeerConnection.instances.push(this);
    }
    addTransceiver() {}
    async createOffer() {
      return { type: "offer", sdp: "v=0\r\nm=video 9\r\n" };
    }
    async setLocalDescription(desc: { type: string; sdp: string }) {
      this.localDescription = desc;
    }
    async setRemoteDescription() {}
    async addIceCandidate() {}
    close() {
      this.connectionState = "closed";
    }
  }

  function fakeVideoElement() {
    return {
      srcObject: null,
      addEventListener() {},
      removeEventListener() {},
      cancelVideoFrameCallback() {},
      requestVideoFrameCallback() {
        return 1;
      },
      play: () => Promise.resolve(),
    } as unknown as HTMLVideoElement;
  }

  it("uses full ICE gathering without trickle or video_ice fields for legacy sandboxes", async () => {
    const prevRTC = globalThis.RTCPeerConnection;
    const prevMS = globalThis.MediaStream;
    FakePeerConnection.instances = [];
    Object.defineProperty(globalThis, "RTCPeerConnection", { configurable: true, value: FakePeerConnection });
    Object.defineProperty(globalThis, "MediaStream", { configurable: true, value: class FakeMediaStream { getTracks() { return []; } } });
    const sent: unknown[] = [];
    const connection = {
      send: async (cmd: unknown) => {
        sent.push(cmd);
      },
    } as unknown as BrowserLiveConnection;
    try {
      const receiver = receiveTabVideo(fakeVideoElement(), connection, "tab-1", [], () => {}, { trickle: false });
      await new Promise((r) => setTimeout(r, 0));
      const peer = FakePeerConnection.instances[0]!;
      // Offer is not sent before ICE gathering finishes, and candidates are never sent as video_ice.
      assert.equal(sent.length, 0);
      peer.onicecandidate?.({ candidate: { candidate: "candidate:1 1 udp 1 1.2.3.4 9 typ host", sdpMid: "0", sdpMLineIndex: 0 } });
      assert.equal(sent.length, 0);
      peer.iceGatheringState = "complete";
      peer.onicecandidate?.({ candidate: null });
      await new Promise((r) => setTimeout(r, 0));
      assert.deepEqual(sent, [{ type: "video_offer", tab_id: "tab-1", sdp: "v=0\r\nm=video 9\r\n" }]);
      assert.equal("trickle" in (sent[0] as Record<string, unknown>), false);
      receiver.close();
    } finally {
      Object.defineProperty(globalThis, "RTCPeerConnection", { configurable: true, value: prevRTC });
      Object.defineProperty(globalThis, "MediaStream", { configurable: true, value: prevMS });
    }
  });

  it("sends trickle video_offer and video_ice candidates when advertised by the sandbox", async () => {
    const prevRTC = globalThis.RTCPeerConnection;
    const prevMS = globalThis.MediaStream;
    FakePeerConnection.instances = [];
    Object.defineProperty(globalThis, "RTCPeerConnection", { configurable: true, value: FakePeerConnection });
    Object.defineProperty(globalThis, "MediaStream", { configurable: true, value: class FakeMediaStream { getTracks() { return []; } } });
    const sent: unknown[] = [];
    const connection = {
      send: async (cmd: unknown) => {
        sent.push(cmd);
      },
    } as unknown as BrowserLiveConnection;
    try {
      const receiver = receiveTabVideo(fakeVideoElement(), connection, "tab-1", [], () => {}, { trickle: true });
      await new Promise((r) => setTimeout(r, 0));
      const peer = FakePeerConnection.instances[0]!;
      peer.onicecandidate?.({ candidate: { candidate: "candidate:1 1 udp 1 1.2.3.4 9 typ srflx", sdpMid: "0", sdpMLineIndex: 0 } });
      await new Promise((r) => setTimeout(r, 0));
      assert.deepEqual(sent, [
        { type: "video_offer", tab_id: "tab-1", sdp: "v=0\r\nm=video 9\r\n", trickle: true },
        { type: "video_ice", tab_id: "tab-1", candidate: "candidate:1 1 udp 1 1.2.3.4 9 typ srflx", sdp_mid: "0", sdp_mline_index: 0 },
      ]);
      receiver.close();
    } finally {
      Object.defineProperty(globalThis, "RTCPeerConnection", { configurable: true, value: prevRTC });
      Object.defineProperty(globalThis, "MediaStream", { configurable: true, value: prevMS });
    }
  });
});
