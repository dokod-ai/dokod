import { useContext } from "react";
import {
  ChevronDownIcon,
  ChevronUpIcon,
  PhoneLinedIcon,
} from "@dokod/ui-system/icons/system-icons";
import { useDokodI18n } from "../../i18n";
import { ChatCollapsibleMotionContext } from "./markdown/context";

export function VoiceMinutesHeader({ title }: { title: string }) {
  return (
    <div className="chat-voice-minutes__header" role="heading" aria-level={2}>
      <PhoneLinedIcon size={14} aria-hidden />
      <span>{title}</span>
    </div>
  );
}

/** Folds by section. The collapsible class and attribute let jumps wait for the row to open. */
export function VoiceMinutesToggle({
  collapsed,
  hiddenSections,
  onToggle,
}: {
  collapsed: boolean;
  hiddenSections: number;
  onToggle: () => void;
}) {
  const { t } = useDokodI18n();
  const motion = useContext(ChatCollapsibleMotionContext);
  const Chevron = collapsed ? ChevronDownIcon : ChevronUpIcon;
  return (
    <div
      className="chat-markdown-collapsible chat-voice-minutes__toggle-row"
      data-collapsed={collapsed ? "true" : undefined}
      data-agent-annotation-exclude="true"
    >
      <button
        type="button"
        className="chat-markdown-collapsible__toggle"
        data-agent-transcript-scroll-away-intent
        aria-expanded={!collapsed}
        onClick={() => {
          motion?.onUserToggleStart?.();
          onToggle();
        }}
      >
        <span>
          {collapsed
            ? t("common.chat.markdown.expandSections", { count: hiddenSections })
            : t("common.chat.markdown.collapseReply")}
        </span>
        <Chevron size={12} className="chat-markdown-collapsible__chevron" aria-hidden />
      </button>
    </div>
  );
}
