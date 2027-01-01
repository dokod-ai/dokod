import {
  Children,
  createContext,
  memo,
  useRef,
  useState,
  type ComponentType,
  type ReactNode,
} from "react";
import { Avatar } from "@dokod/ui-system/components/avatar";
import { BareIconButton } from "@dokod/ui-system/components/bare-icon-button";
import { StatusDot } from "@dokod/ui-system/components/status-dot";
import {
  OverflowTooltip,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@dokod/ui-system/components/tooltip";
import {
  CloudRuntimeLinedIcon,
  LocalRuntimeLinedIcon,
} from "@dokod/ui-system/icons/runtime-location-icons";
import {
  ChatIcon,
  LayersLinedIcon,
  LocalComputerLinedIcon,
  ThinkingIcon,
  ToolsIcon,
} from "@dokod/ui-system/icons/system-icons";
import { AgentNavigationIcon } from "../WorkbenchSurfaceIcons";
import { Popover, PopoverTrigger, PopoverContent } from "@dokod/ui-system/components/popover";
import { resolveAgentArtwork } from "./ChatLayout";
import { fullModelLabel, shortModelLabel } from "./compactModelLabel";
import { ModelLabel } from "./ModelLabel";
import type { DokodTranscriptMessage, TranscriptRun } from "./conversation";
import type { ChatAvatarActivity } from "./ToolResult";
import { useDokodI18n } from "../../i18n";
import type { Attachment, Person } from "./ConversationMessagesContext";

export const Row = createContext<{
  message: DokodTranscriptMessage;
  run?: TranscriptRun;
  final: boolean;
  header: boolean;
  avatarActivity: ChatAvatarActivity;
  assistantChromeKey: string;
  isLatest: boolean;
  inReplyAttachments?: readonly Attachment[];
  showInRowRunFooter: boolean;
  continuesPrevUser: boolean;
  continuesNextUser: boolean;
  choicesDismissed: boolean;
  choicesDisabled: boolean;
  readonlyChoices?: readonly string[];
  choicesAnimateEnter: boolean;
  isPendingConfirmation: boolean;
  savedInboxItemId: string | undefined;
  isSavingToInbox: boolean;
  contextMenuOpen: boolean;
  collapseEnabled: boolean;
  collapsed: boolean;
  voiceMinutesCandidate: boolean;
  collapseMaxHeight?: number;
  collapseMinOverflow?: number;
} | null>(null);
function ProfileSection({
  title,
  icon: SectionIcon,
  children,
}: {
  title?: string;
  icon?: ComponentType<{ size?: number; className?: string; "aria-hidden"?: boolean }>;
  children: ReactNode;
}) {
  if (!Children.toArray(children).length) return null;
  return (
    <section className="grid gap-1.5 py-2.5 last:pb-0">
      {title ? (
        <h4 className="m-0 flex items-center gap-1.5 type-meta font-semibold leading-4 text-[var(--text-primary)]">
          {SectionIcon ? (
            <SectionIcon
              aria-hidden
              size={14}
              className="shrink-0 text-[var(--text-secondary)]"
            />
          ) : null}
          {title}
        </h4>
      ) : null}
      <dl
        className={`m-0 grid grid-cols-[max-content_minmax(0,1fr)] gap-x-3 gap-y-1.5 ${
          title ? "pl-3" : ""
        } type-meta leading-4`}
      >
        {children}
      </dl>
    </section>
  );
}

function ProfileDetail({
  label,
  value,
  modelName = false,
  description,
  descriptionLabel,
  status,
  icon,
}: {
  label: string;
  value: string;
  /** `value` is a model label: shown without its vendor, in full on hover. */
  modelName?: boolean;
  icon?: ReactNode;
  description?: string;
  descriptionLabel?: string;
  status?: ReactNode;
}) {
  return (
    <div className="contents">
      <dt className="whitespace-nowrap text-[var(--text-secondary)]">{label}</dt>
      <dd className="m-0 flex min-w-0 items-start justify-between gap-2 text-[var(--text-primary)]">
        <span className="grid min-w-0 gap-0.5">
          <OverflowTooltip
            label={value}
            targetSelector=".truncate"
            alwaysShow={modelName && shortModelLabel(value) !== value}
          >
            <span className="flex min-w-0 items-center gap-1">
              {icon}
              {modelName ? (
                <ModelLabel className="min-w-0 truncate" label={value} title={null} />
              ) : (
                <span className="min-w-0 truncate">{value}</span>
              )}
            </span>
          </OverflowTooltip>
          {description && !descriptionLabel ? (
            <span className="text-[var(--text-secondary)]">{description}</span>
          ) : null}
        </span>
        {status}
      </dd>
      {description && descriptionLabel ? (
        <>
          <dt className="whitespace-nowrap text-[var(--text-secondary)]">
            {descriptionLabel}
          </dt>
          <dd className="m-0 min-w-0 truncate text-[var(--text-primary)]">
            {description}
          </dd>
        </>
      ) : null}
    </div>
  );
}

function RuntimeLocationIcon({ location }: { location?: "cloud" | "local" }) {
  if (location === "cloud") {
    return (
      <CloudRuntimeLinedIcon
        aria-hidden
        size={14}
        className="shrink-0 text-[var(--text-secondary)]"
      />
    );
  }
  if (location === "local") {
    return (
      <LocalRuntimeLinedIcon
        aria-hidden
        size={14}
        className="dokod-workspace-local-icon shrink-0 text-[var(--text-secondary)]"
      />
    );
  }
  return (
    <LocalComputerLinedIcon
      aria-hidden
      size={14}
      className="shrink-0 text-[var(--text-secondary)]"
    />
  );
}

function AgentArtworkIcon({ agentKey }: { agentKey?: string | null }) {
  const url = agentKey?.trim()
    ? resolveAgentArtwork(agentKey, "threadColorful").url
    : null;
  return url ? (
    <img
      alt=""
      aria-hidden
      src={url}
      className="size-3.5 shrink-0 rounded-[3px] object-cover"
    />
  ) : null;
}

function ParticipantStatus({
  label,
  text,
  positive,
}: {
  label: string;
  text: string;
  positive: boolean;
}) {
  return (
    <span
      role="status"
      aria-label={label}
      className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap type-meta text-[var(--text-secondary)]"
    >
      <StatusDot size="xs" tone={positive ? "green" : "neutral"} />
      {text}
    </span>
  );
}

export const ChatParticipant = memo(function ChatParticipant({
  person,
  role,
}: {
  person: Person;
  role?: "user" | "assistant";
}) {
  const { t } = useDokodI18n();
  const [open, setOpen] = useState(false);
  const skipRestoreFocus = useRef(false);
  const isUser = role ? role === "user" : Boolean(person.userId);
  const avatarSrc =
    person.avatarUrl?.trim() ||
    (!isUser && person.agentKey?.trim()
      ? resolveAgentArtwork(person.agentKey, "threadColorful").url
      : null);
  const avatarTransform =
    isUser && Boolean(avatarSrc) && person.avatarTransform === true;
  const computerDetail =
    !person.hideComputerDetail && person.computerLabel?.trim() ? (
      <ProfileDetail
        label={t("common.chat.messages.profile.computer")}
        value={person.computerLabel}
        icon={<RuntimeLocationIcon location={person.computerLocation} />}
        status={
          <ParticipantStatus
            label={t("common.chat.messages.profile.computerStatus")}
            text={
              person.computerOnline === undefined
                ? t("common.chat.messages.profile.unknown")
                : person.computerOnline
                  ? t("common.chat.messages.profile.online")
                  : t("common.chat.messages.profile.offline")
            }
            positive={person.computerOnline === true}
          />
        }
      />
    ) : null;
  const workspaceDetail = person.workspaceLabel?.trim() ? (
    <ProfileDetail
      label={t("common.chat.messages.profile.workspace")}
      value={person.workspaceLabel}
      icon={<RuntimeLocationIcon location={person.workspaceLocation} />}
      description={person.workspaceSpec}
      descriptionLabel={t("common.chat.messages.profile.workspaceConfig")}
      status={
        person.workspaceStatus ? (
          <ParticipantStatus
            label={t("common.chat.messages.profile.workspaceStatus")}
            text={person.workspaceStatus.text}
            positive={person.workspaceStatus.positive}
          />
        ) : undefined
      }
    />
  ) : null;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        className="chat-person"
        aria-label={t("common.chat.messages.openProfileCardAria", {
          name: person.name,
        })}
      >
        {person.avatarUrl ? (
          <img src={person.avatarUrl} alt="" />
        ) : (
          <span className="chat-person-avatar" aria-hidden="true">
            {person.name.trim().slice(0, 1).toUpperCase() || "?"}
          </span>
        )}
        <span className="chat-person-name">{person.name}</span>
      </PopoverTrigger>
      <PopoverContent
        mobilePresentation="anchored"
        align={isUser ? "end" : "start"}
        side={isUser ? "left" : "right"}
        sideOffset={8}
        collisionPadding={12}
        className={
          isUser
            ? "w-[min(280px,calc(100vw-24px))] p-0"
            : "w-[min(360px,calc(100vw-24px),var(--radix-popover-content-available-width))] p-0"
        }
        onCloseAutoFocus={(event) => {
          if (skipRestoreFocus.current) {
            event.preventDefault();
            skipRestoreFocus.current = false;
          }
        }}
      >
        <section className="grid gap-3 p-3">
          {person.profileTitle ? (
            <h4 className="m-0 truncate type-body-strong text-[var(--text-primary)]">
              {person.profileTitle}
            </h4>
          ) : (
            <div className="flex min-w-0 items-center gap-2">
              <Avatar
                fallback="initial"
                label={person.name}
                size={32}
                src={avatarSrc}
                transform={avatarTransform}
              />
              <div className="grid min-w-0 flex-1 gap-0.5">
                <div className="flex min-w-0 items-center gap-2">
                  <h4 className="m-0 truncate type-body-strong text-[var(--text-primary)]">
                    {person.profileAction ? (
                      <button
                        type="button"
                        className="truncate text-left type-body-strong text-[var(--text-primary)] hover:text-[var(--text-secondary)]"
                        onClick={() => {
                          skipRestoreFocus.current = true;
                          setOpen(false);
                          person.profileAction?.onSelect();
                        }}
                      >
                        {person.name}
                      </button>
                    ) : (
                      person.name
                    )}
                  </h4>
                  {isUser ? (
                    <ParticipantStatus
                      label={t("common.chat.messages.profile.userStatus")}
                      text={
                        person.online === undefined
                          ? t("common.chat.messages.profile.unknown")
                          : person.online
                            ? t("common.chat.messages.profile.online")
                            : t("common.chat.messages.profile.offline")
                      }
                      positive={person.online === true}
                    />
                  ) : null}
                  {!isUser && person.profileAction ? (
                    <Tooltip>
                      <TooltipTrigger
                        asChild
                        onFocus={(event) => event.preventDefault()}
                      >
                        <BareIconButton
                          aria-label={person.profileAction.label}
                          className="shrink-0 max-[640px]:size-11"
                          size="md"
                          onClick={() => {
                            skipRestoreFocus.current = true;
                            setOpen(false);
                            person.profileAction?.onSelect();
                          }}
                        >
                          <ChatIcon aria-hidden size={24} className="size-6" />
                        </BareIconButton>
                      </TooltipTrigger>
                      <TooltipContent side="top">
                        {person.profileAction.label}
                      </TooltipContent>
                    </Tooltip>
                  ) : null}
                </div>
                <span className="type-meta leading-4 text-[var(--text-secondary)]">
                  {isUser
                    ? person.memberPresent
                      ? t("common.chat.messages.profile.member")
                      : t("common.chat.messages.profile.formerMember")
                    : person.agentSectionLabelAsTitle && person.agentSectionLabel
                      ? person.agentSectionLabel
                      : t("common.chat.messages.profile.agent")}
                </span>
              </div>
              {!isUser && !person.profileAction && !person.statusHidden ? (
                <ParticipantStatus
                  label={t("common.chat.messages.profile.agentStatus")}
                  text={t("common.chat.messages.profile.unknown")}
                  positive={false}
                />
              ) : null}
            </div>
          )}

          {!isUser ? (
            <div className="grid divide-y divide-[var(--border-2)] border-t border-[var(--border-2)]">
              <ProfileSection
                icon={person.hideAgentSectionTitle ? undefined : AgentNavigationIcon}
                title={
                  person.hideAgentSectionTitle || person.agentSectionLabelAsTitle
                    ? undefined
                    : person.agentSectionLabel ||
                      t("common.chat.messages.profile.sectionAgent")
                }
              >
                {person.agentLabel?.trim() ? (
                  <ProfileDetail
                    label={t("common.chat.messages.profile.agent")}
                    value={person.agentLabel}
                    icon={
                      <AgentArtworkIcon
                        agentKey={person.agentArtworkKey ?? person.agentKey}
                      />
                    }
                  />
                ) : null}
                {person.agentKey?.trim() ? (
                  <ProfileDetail
                    label={t("common.chat.messages.profile.provider")}
                    value={person.agentKey}
                    icon={<AgentArtworkIcon agentKey={person.agentKey} />}
                  />
                ) : null}
                {person.model?.trim() ? (
                  <ProfileDetail
                    label={t("common.chat.messages.profile.model")}
                    value={fullModelLabel(person.model, person.model)}
                    modelName
                    icon={
                      <ThinkingIcon
                        aria-hidden
                        size={14}
                        className="shrink-0 text-[var(--text-secondary)]"
                      />
                    }
                  />
                ) : null}
                {person.modelQuota}
                {person.computerInAgentSection ? computerDetail : null}
                {person.workspaceInAgentSection ? workspaceDetail : null}
              </ProfileSection>
              <ProfileSection
                icon={ToolsIcon}
                title={t("common.chat.messages.profile.sectionTask")}
              >
                {!person.computerInAgentSection ? computerDetail : null}
              </ProfileSection>
              <ProfileSection
                icon={LayersLinedIcon}
                title={t("common.chat.messages.profile.sectionWorkspace")}
              >
                {!person.workspaceInAgentSection ? workspaceDetail : null}
              </ProfileSection>
            </div>
          ) : null}
        </section>
      </PopoverContent>
    </Popover>
  );
});
