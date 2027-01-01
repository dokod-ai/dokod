import { createContext } from "react";

/**
 * Shows a computer's status beside the assistant chat and reports whether it
 * did. Off the assistant page it answers false (or is absent) and the caller
 * goes to the Computers & Agents page instead.
 */
export const OpenComputerStatusContext = createContext<
  ((computerId: string, opener?: HTMLElement | null) => boolean) | undefined
>(undefined);
