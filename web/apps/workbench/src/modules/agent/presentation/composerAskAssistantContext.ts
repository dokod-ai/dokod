import { createContext } from "react";

/** Host action that puts a prompt into doko's composer and shows it, without sending. */
export const ComposerAskAssistantContext = createContext<((prompt: string) => void) | undefined>(
  undefined,
);
