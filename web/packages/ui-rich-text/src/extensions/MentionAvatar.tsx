import { Avatar } from "@dokod/ui-system/components/avatar";
import type { RichTextMentionPresentation } from "../types/mention.ts";

export function MentionAvatar({
  avatar,
  label
}: {
  avatar: NonNullable<RichTextMentionPresentation["avatar"]>;
  label: string;
}) {
  return (
    <Avatar
      className="rounded-[3px]"
      label={label}
      size={16}
      src={avatar.url || avatar.fallbackUrl}
      fallbackSrc={avatar.fallbackUrl}
      transform={Boolean(avatar.url) && avatar.clientTransform === true}
      imageProps={{ decoding: "async", loading: "lazy", draggable: false }}
    />
  );
}
