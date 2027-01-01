import { lazyInlineCard } from "../../shared/chat/lazyInlineCard";

export const HandoffQuestionView = lazyInlineCard(async () => ({
  default: (await import("./presentation/Handoffs")).HandoffQuestionView,
}));
