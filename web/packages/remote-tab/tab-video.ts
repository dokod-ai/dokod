import { gatherCandidates } from "./gathering.ts";
import type { BrowserLiveConnection } from "@dokod/sdk/browser-live";
import { videoFacts, type VideoFacts, type VideoFailure } from "./tab-info.ts";

const DISCONNECTED_RECOVERY_MS = 8_000;

// Prefer the decoded video frame's own aspect ratio while media is active so
// the screen stays flush with <video> and avoids object-fit letterboxing during
// control-plane video_size / media-plane WebRTC timing skew; fall back to the
// remote viewport ratio before the first frame arrives.
export function resolveFrameRatio(
  videoWidth: number,
  videoHeight: number,
  hasVideo: boolean,
  fallbackWidth: number,
  fallbackHeight: number,
): number | undefined {
  if (hasVideo && videoWidth > 0 && videoHeight > 0) {
    return videoWidth / videoHeight;
  }
  if (fallbackWidth > 0 && fallbackHeight > 0) {
    return fallbackWidth / fallbackHeight;
  }
  return undefined;
}

export interface ReceiveTabVideoOptions {
  /** Send trickle-ICE (`video_offer.trickle` + `video_ice`) only when advertised by the sandbox. */
  readonly trickle?: boolean;
}

// Establishes a WebRTC receiver that can keep running across in-place
// `replaceTrack` tab switches via `setTab()`. Uses trickle-ICE when supported
// by the sandbox, and falls back to full ICE gathering without `trickle` or
// `video_ice` fields for older Browser sandboxes.
export function receiveTabVideo(
  element: HTMLVideoElement,
  connection: BrowserLiveConnection,
  tab: string,
  iceServers: RTCIceServer[],
  onState: (state: "closed" | "playing" | "interrupted" | "failed", failure?: VideoFailure) => void,
  options: ReceiveTabVideoOptions = {},
) {
  const trickle = Boolean(options.trickle);
  const peer = new RTCPeerConnection({ iceServers });
  let currentTab = tab;
  let closed = false;
  let remoteDescriptionSet = false;
  const pendingRemoteICE: RTCIceCandidateInit[] = [];
  let pendingFrame: number | undefined;
  let disconnectedTimer: ReturnType<typeof setTimeout> | undefined;
  let gathering: ReturnType<typeof gatherCandidates> | undefined;
  const deadline = setTimeout(() => failed("timeout"), 20_000);

  function stopTracks(stream: MediaProvider | null) {
    if (stream instanceof MediaStream) {
      for (const track of stream.getTracks()) track.stop();
    }
  }
  function clearDisconnectedTimer() {
    if (disconnectedTimer !== undefined) {
      clearTimeout(disconnectedTimer);
      disconnectedTimer = undefined;
    }
  }
  function sendGatheredOffer() {
    if (closed || !peer.localDescription) return;
    void connection
      .send({ type: "video_offer", tab_id: currentTab, sdp: peer.localDescription.sdp })
      .catch(() => failed("failed"));
  }
  function close() {
    if (closed) return;
    closed = true;
    clearTimeout(deadline);
    clearDisconnectedTimer();
    gathering?.cancel();
    element.removeEventListener("loadeddata", playing);
    if (pendingFrame !== undefined) element.cancelVideoFrameCallback(pendingFrame);
    peer.ontrack = null;
    peer.onicecandidate = null;
    peer.onconnectionstatechange = null;
    peer.close();
    stopTracks(element.srcObject);
    element.srcObject = null;
    onState("closed");
  }
  function failed(failure: VideoFailure) {
    if (closed) return;
    close();
    onState("failed", failure);
    void connection.send({ type: "video_stop", tab_id: currentTab }).catch(() => {});
  }
  function playing() {
    if (closed || peer.connectionState !== "connected") return;
    clearTimeout(deadline);
    onState("playing");
  }
  function updateVideoState() {
    if (pendingFrame !== undefined) element.cancelVideoFrameCallback(pendingFrame);
    pendingFrame = undefined;
    if (peer.connectionState === "failed" || peer.connectionState === "closed") {
      failed("network");
      return;
    }
    if (peer.connectionState === "disconnected") {
      onState("interrupted");
      if (disconnectedTimer === undefined) {
        disconnectedTimer = setTimeout(() => {
          disconnectedTimer = undefined;
          if (!closed && peer.connectionState !== "connected") failed("network");
        }, DISCONNECTED_RECOVERY_MS);
      }
      return;
    }
    if (peer.connectionState === "connected" && element.srcObject) {
      clearDisconnectedTimer();
      pendingFrame = element.requestVideoFrameCallback(() => {
        pendingFrame = undefined;
        playing();
      });
    }
  }
  if (trickle) {
    peer.onicecandidate = ({ candidate }) => {
      if (closed || !candidate?.candidate) return;
      void connection
        .send({
          type: "video_ice",
          tab_id: currentTab,
          candidate: candidate.candidate,
          ...(candidate.sdpMid !== null ? { sdp_mid: candidate.sdpMid } : {}),
          ...(candidate.sdpMLineIndex !== null ? { sdp_mline_index: candidate.sdpMLineIndex } : {}),
        })
        .catch(() => {});
    };
  } else {
    gathering = gatherCandidates(peer, iceServers, sendGatheredOffer);
  }
  peer.ontrack = ({ track }) => {
    stopTracks(element.srcObject);
    element.srcObject = new MediaStream([track]);
    updateVideoState();
    void element.play().catch((error: unknown) => {
      // Pausing a freshly parked/detached tab aborts an in-flight play() promise; keep the receiver alive.
      if (error instanceof DOMException && error.name === "AbortError") return;
      failed("failed");
    });
  };
  peer.onconnectionstatechange = updateVideoState;
  // A window that nobody sees draws no frames, but the video still arrives in it.
  element.addEventListener("loadeddata", playing);
  peer.addTransceiver("video", { direction: "recvonly" });
  void peer
    .createOffer()
    .then((offer) => peer.setLocalDescription(offer))
    .then(() => {
      if (closed || !peer.localDescription) return;
      if (trickle) {
        return connection.send({
          type: "video_offer",
          tab_id: currentTab,
          sdp: peer.localDescription.sdp,
          trickle: true,
        });
      }
      gathering?.started();
    })
    .catch(() => failed("failed"));
  return {
    close,
    failed,
    isConnected(): boolean {
      return !closed && peer.connectionState === "connected";
    },
    setTab(nextTabId: string): void {
      currentTab = nextTabId;
    },
    async facts(): Promise<VideoFacts | undefined> {
      return closed ? undefined : videoFacts((await peer.getStats()).values());
    },
    answer(sdp: string) {
      if (closed) return;
      void peer
        .setRemoteDescription({ type: "answer", sdp })
        .then(() => {
          remoteDescriptionSet = true;
          while (pendingRemoteICE.length > 0 && !closed) {
            const candidate = pendingRemoteICE.shift()!;
            void peer.addIceCandidate(candidate).catch(() => {});
          }
        })
        .catch(() => failed("failed"));
    },
    addIceCandidate(candidate: RTCIceCandidateInit) {
      if (closed || !candidate.candidate) return;
      if (!remoteDescriptionSet) {
        if (pendingRemoteICE.length < 64) pendingRemoteICE.push(candidate);
        return;
      }
      void peer.addIceCandidate(candidate).catch(() => {});
    },
  };
}
