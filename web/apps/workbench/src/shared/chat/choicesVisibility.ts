import { createContext } from "react";

/** Reports a rendered choices group to the conversation that tracks which ones the reader has seen. */
export type ObserveChoices = (messageId: string, element: HTMLElement) => () => void;

export const ChoicesVisibilityContext = createContext<ObserveChoices | null>(null);
