import { toast } from "@dokod/ui-system/components/sonner";

interface AgentTarget {
  readonly computerId: string;
  readonly agentKey: string;
}

export function agentSignedInToastId(ref: AgentTarget): string {
  return `agent-signed-in:${ref.computerId}:${ref.agentKey}`;
}

/** The one notice an account gets when its first Agent becomes doko's primary. */
export function primaryConfiguredToastId(ref: AgentTarget): string {
  return `primary-agent-configured:${ref.computerId}:${ref.agentKey}`;
}

/** That notice already covers this Agent's sign-in, whichever of the two arrives first. */
export function primaryConfiguredToastShown(ref: AgentTarget): boolean {
  return toast.getToasts().some((item) => item.id === primaryConfiguredToastId(ref));
}
