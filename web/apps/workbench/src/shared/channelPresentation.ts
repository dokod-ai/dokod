import { ClockPlusLinedIcon } from "@dokod/ui-system/icons";
import {
  AppWindowIcon,
  DiscordColorBrandIcon,
  LarkBrandIcon,
  MessageSquareTextIcon,
  SlackBrandIcon,
  TelegramBrandIcon,
} from "@dokod/ui-system/icons/system-icons";
import { AssistantMonochromeIcon } from "./WorkbenchSurfaceIcons";
import { t } from "../i18n";

const channelIcons = {
  feishu: LarkBrandIcon,
  lark: LarkBrandIcon,
  slack: SlackBrandIcon,
  telegram: TelegramBrandIcon,
  discord: DiscordColorBrandIcon,
} as const;

export function channelPresentation(channel: unknown) {
  if (typeof channel !== "string" || !Object.hasOwn(channelIcons, channel)) {
    return undefined;
  }
  const key = channel as keyof typeof channelIcons;
  return {
    label: t(`common.channels.${key}`),
    icon: channelIcons[key],
  };
}

const inputOriginMarks = {
  im: { labelKey: "agent.conversation.imChannel", icon: MessageSquareTextIcon },
  assistant: { labelKey: "agent.conversation.assistantRole", icon: AssistantMonochromeIcon },
  automation: { labelKey: "common.channels.automation", icon: ClockPlusLinedIcon },
  inline_html: { labelKey: "agent.conversation.fromPage", icon: AppWindowIcon },
} as const;

export type MarkedInputOrigin = keyof typeof inputOriginMarks;

export function markedInputOrigin(origin: unknown): MarkedInputOrigin | undefined {
  if (typeof origin === "string" && Object.hasOwn(inputOriginMarks, origin)) {
    return origin as MarkedInputOrigin;
  }
  return undefined;
}

export function inputOriginPresentation(origin: MarkedInputOrigin) {
  const mark = inputOriginMarks[origin];
  return { label: t(mark.labelKey), icon: mark.icon };
}
