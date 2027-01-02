import type { ComponentType, ReactNode } from "react";
import type { PromptFolderSource } from "./promptFolders";
export interface PromptThreadMention {
  kind: "thread";
  scopeId: string;
  targetId: string;
  href: string;
  name: string;
  title: string;
  scope: string;
  agentName: string;
  status: string;
}
export interface PromptComposerAttachment {
  id: string;
  name: string;
  status: string;
  error?: string;
  /** How uploading again can help a failed attachment. */
  recovery?: "reupload" | "reselect";
  mimeType?: string;
  sizeBytes?: number;
  previewUrl?: string;
  previewFallbackUrl?: string;
  videoPreviewUrl?: string;
  /** Set on an attachment made from a long paste; the composer offers to put it back as text. */
  pastedText?: string;
  reference?: { readonly attachmentId?: string; readonly resourceId?: string };
}

export interface PromptComposerLabels {
  input: string;
  placeholder: string;
  attach: string;
  mentionTrigger?: string;
  slashTrigger?: string;
  send: string;
  sending: string;
  cancel: string;
  cancelling?: string;
  removeAttachment: (name: string) => string;
  attachmentStatus: (status: string) => string;
}

/** Tries one failed attachment again without touching the draft or the other attachments. */
export interface PromptAttachmentRecovery {
  readonly reupload: (id: string) => void;
  readonly replace: (id: string, file: File) => void;
}

export type PromptComposerLayout = "auto" | "two-row";

export interface PromptComputerMention {
  readonly computerId: string;
  readonly computerKind: "cloud" | "local";
  readonly name: string;
  readonly status: "ready" | "paused" | "offline" | "starting";
  readonly statusLabel?: string;
  readonly searchKeywords?: string;
}

export interface PromptComputerOverloadStatusProps {
  readonly computerId: string;
  /** The row's own status, shown while the computer is not overloaded. */
  readonly children: ReactNode;
}

export interface PromptComputerTaskCountProps {
  readonly computerId: string;
}

export interface PromptComputerCatalog {
  readonly items: readonly PromptComputerMention[];
  readonly OverloadStatus?: ComponentType<PromptComputerOverloadStatusProps>;
  /** The running Tasks in the files of the row's computer, at the row's end while it is ready. */
  readonly TaskCount?: ComponentType<PromptComputerTaskCountProps>;
  /** Lets the composer stay on a folder; without it the palette only picks a computer for the message. */
  readonly folders?: PromptFolderSource;
  /** Computer of the conversation's latest dispatched Task; the palette starts on a different one. */
  readonly lastComputerId?: string;
  readonly onOpen?: () => void;
  readonly onOpenPreferences?: () => void;
  readonly onPreloadPreferences?: () => void;
}

export interface AgentPromptComposerProps {
  computerCatalog?: PromptComputerCatalog;
  contentScopeKey?: string;
  replyPreview?: ReactNode;
  focusRevision?: number;
  takePendingInsert?: () => string | undefined;
  onMentionClick?: (href: string) => void;
  onCancelReply?: () => void;
  /** Optional control rendered immediately outside the left edge of the composer shell. */
  dockLeading?: ReactNode;
  leading?: ReactNode;
  toolbar?: ReactNode;
  controlsPlacement?: "footer" | "prompt-input";
  /**
   * Controls prompt-input shell geometry when `controlsPlacement="prompt-input"`.
   * - `"auto"` (default): single-row capsule that morphs to two rows on multiline/attachments.
   * - `"two-row"`: persistent compact two-row layout without single/double-row morphing.
   */
  composerLayout?: PromptComposerLayout;
  /**
   * Renders explicit `@`, `$` and `/` quick trigger buttons alongside the attachment
   * button when the corresponding palette is available.
   */
  showPaletteTriggers?: boolean;
  toolbarPlacement?: "end" | "top-start";
  /**
   * Offers voice input: a microphone button before the send button. While the user speaks the
   * draft gives way to a loudness display, and what was said lands in the draft as text.
   */
  voiceInput?: boolean;
  draftReferences?: ReactNode;
  draftReferenceCount?: number;
  hasAdditionalContent?: boolean;
  submitDisabledReason?: string;
  /** Blocks send and Enter-submit without showing any reason; typing stays enabled. */
  submitLocked?: boolean;
  setupAction?: import("./ComposerSetupHint").ComposerSetupAction;
  note?: ReactNode;
  disabledReason?: string;
  threadCatalog?: PromptThreadCatalog;
  driveCatalog?: PromptDriveCatalog;
  extensionCatalog?: PromptExtensionCatalog;
  slashCommands?: PromptSlashCommands;
  actionPlacement?: "prompt-input" | "footer";
  layout?: "hero" | "dock" | "embedded";
  surface?: "default" | "field";
  showAction?: boolean;
  submitOnEnter?: boolean;
  value: string;
  onChange: (value: string, meta?: { readonly programmatic?: boolean }) => void;
  /** Called whenever the composer input gains or loses focus. */
  onFocusedChange?: (focused: boolean) => void;
  /** `draftContinues`: sent while dictating; the user goes on in the composer, so a rejected message must come back to it. */
  onSend?: (options: { readonly draftContinues: boolean }) => boolean | void;
  /** Lazily reads recent user-sent prompts (most recent first) for empty-composer ArrowUp recall. */
  getRecentSentMessages?: () => readonly string[];
  onCancel?: () => void;
  onFiles: (files: File[]) => void;
  /** Keeps long pastes in the draft; by default they become a text attachment through `onFiles`. */
  longPasteAsText?: boolean;
  onRemoveAttachment: (id: string) => void;
  attachmentRecovery?: PromptAttachmentRecovery;
  onPreviewAttachment?: (id: string) => void;
  canPreviewAttachment?: (id: string) => boolean;
  onPreloadAttachmentPreview?: (id?: string) => void;
  attachments: readonly PromptComposerAttachment[];
  disabled?: boolean;
  canCancel?: boolean;
  cancelling?: boolean;
  submitting?: boolean;
  labels?: PromptComposerLabels;
  /** Optional single-line ghost next-prompt suggestion shown when the composer is empty. */
  promptSuggestion?: string;
  /** Called after the user accepts the ghost suggestion with Tab. */
  onAcceptPromptSuggestion?: () => void;
  /** Called when the user explicitly dismisses the ghost suggestion (Escape). */
  onDismissPromptSuggestion?: () => void;
}

export interface PromptDriveMention {
  kind: "drive-item";
  id: string;
  name: string;
  href: string;
  itemKind: "file" | "folder";
  contentSourceType?: "" | "resource" | "link";
  path?: string;
  contentType?: string;
}
export interface PromptConnectorMention {
  kind: "connector";
  id: string;
  name: string;
  href: string;
  sourceKind: "connector" | "custom-mcp";
  iconUrl?: string;
  brandIcon?: "github" | "lark";
  description?: string;
  statusLabel?: string;
  searchKeywords?: string;
  onAuthorize?: () => void;
}
export interface PromptThreadCatalog {
  loading: boolean;
  error: string;
  onRefresh(): void;
  /** Cold keyword search over historical Threads, merged behind hot directory candidates. */
  onSearch?(query: string, signal: AbortSignal): Promise<readonly PromptThreadMention[]>;
  /** Synchronously peeks a cached thread title without network or sandbox activation. */
  peekTitle?(threadId: string): string | null;
  /** Reads HTTP-only thread metadata to resolve a title on demand without waking any sandbox. */
  resolveTitle?(threadId: string): Promise<string | null>;
}
export interface PromptDriveCatalog {
  loading: boolean;
  error: string;
  onOpen(): void;
  onSearch?(query: string): void;
  onRefresh(): void;
}
export interface PromptExtensionCatalog {
  loading: boolean;
  error: string;
  onOpen(): void;
  onRefresh(): void;
  onManage?(): void;
}

export interface PromptSlashCommands {
  selectionKey: string;
  commands: readonly PromptSlashCommand[];
  known: boolean;
  loading: boolean;
  error: string;
  skillsError?: string;
  skillsLoading?: boolean;
  skillsKnown?: boolean;
  title?: string;
  emptyLabel?: string;
  supportsInlineSkills?: boolean;
  onOpen(prefix?: "/" | "$"): void;
  onRefresh(prefix?: "/" | "$"): void;
  onManageSkills?: () => void;
  /** Hands the "create a Workflow" request to doko; the `$` palette hides its create entry without it. */
  onCreateWorkflow?: () => void;
  /** Hands an "edit this Workflow" request to doko. */
  onEditWorkflow?: (command: PromptSlashCommand) => void;
  /** Deletes a custom Workflow once confirmed; the owner reports a failure itself. */
  onDeleteWorkflow?: (command: PromptSlashCommand) => Promise<unknown>;
}

export type BuiltinSkillIconId =
  | "review"
  | "visual"
  | "browser"
  | "mac"
  | "board"
  | "bugfix";

export interface PromptSlashCommand {
  id?: string;
  name: string;
  label?: string;
  description: string;
  inputHint: string;
  content?: string;
  /** `workflow` is a custom Workflow: offered by `$` only, never by `@` or `/`. */
  kind?: "command" | "skill" | "builtin-skill" | "workflow" | "prompt" | "manage-prompts" | "create-workflow";
  /** Optional semantic icon key for curated built-in skills. */
  icon?: BuiltinSkillIconId;
  /** Extra search aliases (localized terms and English slugs) matched during palette filtering. */
  searchKeywords?: string;
  /** Optional custom insertion text overriding `${prefix}${name} `. */
  insertText?: string;
  /** Optional preview metadata shown in PaletteRowHoverPreview. */
  previewMeta?: string;
  /** When true, omit from default browse view and only match explicit slug searches. */
  hiddenUnlessExplicitSearch?: boolean;
  /** True when this prompt row is a curated built-in template shown to new users with zero saved prompts. */
  isExample?: boolean;
}

export interface AgentQueuedPromptFile {
  readonly name: string;
  readonly mimeType?: string;
  readonly sizeBytes?: number;
  readonly attachmentId?: string;
}
export interface AgentQueuedPrompt {
  id: string;
  text: string;
  actorUserId?: string;
  images: readonly { src: string; fallbackSrc?: string; attachmentId?: string; name: string }[];
  files?: readonly AgentQueuedPromptFile[];
  canEdit: boolean;
  canCancel: boolean;
  canRetry?: boolean;
  statusLabel?: string;
  failureDetail?: string;
  busy: boolean;
}
export interface AgentQueuedPromptPanelProps {
  identityKey?: unknown;
  queuedPrompts: readonly AgentQueuedPrompt[];
  drainingQueuedPromptId: string | null;
  sendQueuedPromptDisabled?: boolean;
  labels: {
    queuedLabel: string;
    editQueuedPrompt: string;
    deleteQueuedPrompt: string;
    removedQueuedPrompt?: string;
    queuedPromptMoreActions: string;
    retryQueuedPrompt: string;
    showAllQueued?: (count: number) => string;
    showFewerQueued?: string;
  };
  onRetryQueuedPrompt?: (id: string) => void;
  onRemoveQueuedPrompt(id: string): void;
  onEditQueuedPrompt(id: string): void;
  onRemovedNoticeChange?: (visible: boolean) => void;
  onQueuedImagePreviewFailed?: (attachmentId: string) => void;
  onQueuedImageError?: (attachmentId: string) => void;
  onPreviewQueuedFile?: (file: AgentQueuedPromptFile, opener: HTMLElement | null) => void;
  onLinkClick?: (href: string) => void;
}
