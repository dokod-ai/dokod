import type { InboxItem } from "@dokod/sdk";
import type { DokodTranslateFn } from "../../../i18n";
import type { ComposerPreviewContent } from "../../../shared/chat/composerPreview";
import { inboxItemMentionMarkdown } from "../domain/inboxMentions";

/** What handing `item` over adds to the assistant's draft; `buildPrompt` words the request around the item's mention. */
export function inboxHandoffContent(
  item: InboxItem,
  title: string,
  t: DokodTranslateFn,
  buildPrompt?: (mention: string) => string,
): ComposerPreviewContent | null {
  const guest = item.originKind === "guest";
  const mention = inboxItemMentionMarkdown(item.id, guest ? t("assistant.inbox.guestNote") : title);
  if (!mention) return null;
  if (buildPrompt) return { kind: "prompt", text: buildPrompt(mention) };
  return guest
    ? { kind: "prompt", text: t("assistant.inbox.guestPrompt", { mention }) }
    : { kind: "mention", text: mention };
}
