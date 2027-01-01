// How long a tab video receiver waits for ICE candidates when falling back to
// non-trickle offers. Descriptions go over in one piece, so firewalled networks
// must not stall past the 15s/20s setup deadlines:
// - relay arrived: wait at most 400ms for remaining candidates;
// - srflx arrived while TURN is configured: wait at most 2.5s for relay before
//   degrading to srflx;
// - neither arrived (e.g. STUN and TURN blackholed): cap total gather at 8s.
const RELAY_GRACE_MS = 400;
const SRFLX_FALLBACK_MS = 2_500;
const MAX_GATHER_MS = 8_000;
const GATHER_TIER_RANK = { none: 0, max: 1, fallback: 2, relay: 3 } as const;

type GatherTier = keyof typeof GATHER_TIER_RANK;

export interface Gathering {
  /** Call it once the peer has its local description. */
  started(): void;
  /** Goes on with the candidates there are. */
  finish(): void;
  /** Stops waiting, without calling onDone. */
  cancel(): void;
}

function hasTurnServer(iceServers: readonly RTCIceServer[]): boolean {
  return iceServers.some((server) => {
    const urls = Array.isArray(server?.urls) ? server.urls : [server?.urls];
    return urls.some((url) => typeof url === "string" && /^turns?:/i.test(url));
  });
}

function candidateKind(candidate: RTCIceCandidate): "relay" | "srflx" | "other" {
  if (candidate.type === "relay" || /\btyp relay\b/.test(candidate.candidate)) return "relay";
  if (candidate.type === "srflx" || /\btyp srflx\b/.test(candidate.candidate)) return "srflx";
  return "other";
}

/** Calls onDone once, when the local description of the peer has the candidates worth waiting for. */
export function gatherCandidates(
  peer: RTCPeerConnection,
  iceServers: readonly RTCIceServer[],
  onDone: () => void,
): Gathering {
  const expectRelay = hasTurnServer(iceServers);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let tier: GatherTier = "none";
  let ended = false;

  const cancel = () => {
    if (ended) return;
    ended = true;
    clearTimeout(timer);
    peer.onicecandidate = null;
    peer.onicegatheringstatechange = null;
  };
  const finish = () => {
    if (ended) return;
    cancel();
    onDone();
  };
  const arm = (next: GatherTier, delayMs: number) => {
    if (ended || GATHER_TIER_RANK[next] <= GATHER_TIER_RANK[tier]) return;
    clearTimeout(timer);
    tier = next;
    timer = setTimeout(finish, delayMs);
  };

  peer.onicegatheringstatechange = () => {
    if (peer.iceGatheringState === "complete") finish();
  };
  peer.onicecandidate = ({ candidate }) => {
    if (!candidate?.candidate) {
      finish();
      return;
    }
    const kind = candidateKind(candidate);
    if (kind === "relay") arm("relay", RELAY_GRACE_MS);
    else if (kind === "srflx") arm(expectRelay ? "fallback" : "relay", expectRelay ? SRFLX_FALLBACK_MS : RELAY_GRACE_MS);
  };

  return {
    started() {
      if (peer.iceGatheringState === "complete") finish();
      else arm("max", MAX_GATHER_MS);
    },
    finish,
    cancel,
  };
}
