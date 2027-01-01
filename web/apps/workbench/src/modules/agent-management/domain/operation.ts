export type OperationKind = "install" | "uninstall" | "login" | "logout";
export type AgentOperation =
  | { readonly phase: "idle" }
  | { readonly phase: "submitting" | "running"; readonly kind: OperationKind };
export type OperationEvent =
  | { type: "submit"; kind: OperationKind }
  | { type: "accepted" | "settled" | "resubmit"; kind: OperationKind };
export function transition(
  state: AgentOperation,
  event: OperationEvent,
): AgentOperation {
  if (event.type === "submit")
    return state.phase === "idle"
      ? { phase: "submitting", kind: event.kind }
      : state;
  if (state.phase === "idle" || state.kind !== event.kind) return state;
  if (event.type === "resubmit")
    return state.phase === "running"
      ? { phase: "submitting", kind: event.kind }
      : state;
  if (event.type === "accepted")
    return state.phase === "submitting"
      ? { phase: "running", kind: event.kind }
      : state;
  return { phase: "idle" };
}
export interface OperationGate {
  readonly state: AgentOperation;
  observe(listener: () => void): () => void;
  begin(kind: OperationKind): boolean;
  accepted(kind: OperationKind): void;
  resubmit(kind: OperationKind): boolean;
  settled(kind: OperationKind): void;
  isInstalled(): boolean;
  canObserve(): boolean;
}
