import { useEffect, type ComponentProps } from "react";
import { useSnapshot } from "valtio";
import { useService } from "@dokod/infra/di";
import { MentionPill } from "@dokod/ui-system/components/mention-pill";
import { LayersLinedIcon } from "@dokod/ui-system/icons/system-icons";
import { useDokodI18n } from "../../../i18n";
import { IAssistantInbox, parseInboxItemMention } from "../contract";
import { describeInboxItem } from "./inboxCard";
import { originMeta } from "./inboxOrigin";

export function InboxMentionPill({
  href,
  fallbackName,
  removable = false,
  removeButtonProps,
}: {
  href: string;
  fallbackName: string;
  removable?: boolean;
  removeButtonProps?: ComponentProps<"button">;
}) {
  const { t, locale } = useDokodI18n();
  const parsed = parseInboxItemMention(href);
  const itemId = parsed?.id ?? "";
  const inbox = useService(IAssistantInbox);
  const snapshot = useSnapshot(inbox.store);
  const active = itemId ? snapshot.items.find(item => item.id === itemId) : undefined;
  const cached = itemId ? snapshot.byId[itemId]?.item : undefined;
  const item = active ?? cached ?? null;

  useEffect(() => {
    if (itemId) inbox.ensureItem(itemId);
  }, [inbox, itemId]);

  const label =
    fallbackName.trim() ||
    (item ? describeInboxItem(item, t, locale).title : "") ||
    itemId;
  const icon = item
    ? originMeta(item, t, 13).icon
    : <LayersLinedIcon aria-hidden size={13} />;

  return (
    <MentionPill
      kind="app"
      icon={icon}
      label={label}
      className="top-0 max-w-full"
      removable={removable}
      removeButtonProps={removeButtonProps}
      withTooltipProvider
    />
  );
}
