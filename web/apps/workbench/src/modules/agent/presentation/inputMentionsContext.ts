import { createContext } from "react";

/**
 * The data of the input mentions history returned, keyed by `${kind}/${id}`
 * in the form a composed link carries it (domain/inputMentions
 * mentionPayloads). History text keeps only placeholders, so chips read their
 * data here; composed links still carry it themselves.
 */
export const InputMentionsContext = createContext<ReadonlyMap<string, string> | null>(null);
