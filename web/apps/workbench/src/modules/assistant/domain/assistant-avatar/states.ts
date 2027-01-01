/* Names of the avatar's states, work activities and ambient cycles. */

export type AssistantAvatarStateId =
  | "idle"
  | "thinking"
  | "wink"
  | "wide"
  | "alert"
  | "notify"
  | "exclaim"
  | "sleep"
  | "sleeping"
  | "done"
  | "sad"
  | "listening"
  | "egg"
  | "hexagon"
  | "play"
  | "orbit"
  | "swirl"
  | "burst"
  | "comet";

/** Semantic conversation / work activity used to match character motion to real running work. */
export type AssistantWorkActivity =
  | "idle"
  | "thinking"
  | "searching"
  | "browsing"
  | "executing"
  | "editing"
  | "orchestrating"
  | "creating"
  | "planning"
  | "waiting"
  | "responding"
  | "working"
  | "done"
  | "attention"
  /** On a call: hearing the user out, or talking. */
  | "listening"
  | "speaking";

export type AssistantAvatarAmbientCycleMode = "hero" | "chat-latest" | "chat-history";
