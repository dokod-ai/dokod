import { Suspense, useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { ConfirmationDialog } from "@dokod/ui-system/components/confirmation-dialog";
import { playUiSound } from "@dokod/ui-system/sound";
import { isImeKeyboardEvent } from "@dokod/ui-system/utils";
import { useDokodI18n } from "../../i18n";
import { PromptMentionPalette } from "./PromptMentionPalette";
import { PromptSlashPalette } from "./PromptSlashPalette";
import {
  PromptComputerPalette,
  defaultPromptComputerIndex,
  filterPromptComputerMentions,
  promptComputerItemKey,
} from "./PromptComputerPalette";
import { resolveComposerButtonTrigger, type ComposerButtonTrigger } from "./composerPaletteTrigger";
import { createComputerMentionMarkdown, mentionedComputerIds } from "./mentions";
import { recallPaletteChoice, rememberPaletteChoice } from "./paletteLastChoice";
import {
  LazyQuickPromptLibraryModal,
  preloadQuickPromptLibraryModal,
} from "./quickPromptLibraryLazy";
import { OverlayErrorBoundary } from "../SurfaceErrorBoundary";
import type { QuickPromptLibraryEntryMode } from "./quickPromptLibraryState";
import {
  filterSlashPromptTemplates,
  getFeaturedSlashPromptTemplates,
  getQuickPromptTemplates,
} from "./quickPromptTemplates";
import {
  buildUnifiedMentionSections,
  flattenMentionNavEntries,
  isPromptMentionSlashItem,
  promptMentionItemKey,
  promptMentionMarkdown,
  type PromptMentionItem,
  type PromptMentionSectionId,
} from "./promptMentionHelpers";
import {
  filterQuickPrompts,
  summarizeQuickPromptContent,
  useQuickPrompts,
  type QuickPromptItem,
} from "./quickPromptsStore";
import {
  MANAGE_PROMPTS_SLASH_COMMAND_ID,
  buildUnifiedSlashSections,
  buildVisiblePromptSlashItems,
  filterPromptSlashCommands,
  flattenSlashNavEntries,
  movePromptHighlight,
  promptForSlashCommand,
  promptMentionTrigger,
  promptSlashItemKey,
  promptSlashTrigger,
  resolveSlashPaletteEnter,
  shouldInterceptSlashPaletteEnter,
  shouldShowPromptSlashManageFooter,
  slashTriggerReplaceLengthForManagePrompts,
  type PromptSlashSectionId,
} from "./promptSlashCommands";
import type { PromptFolder, WorkspacePaletteControls } from "./promptFolders";
import type {
  PromptComputerCatalog,
  PromptComputerMention,
  PromptDriveCatalog,
  PromptExtensionCatalog,
  PromptThreadCatalog,
  PromptSlashCommand,
  PromptSlashCommands,
} from "./promptTypes";

interface DismissedAnchor {
  prefix: "@" | "/" | "$";
  start: number;
}

export interface UsePromptPalettesOptions {
  value: string;
  beforeCursor: string;
  disabled: boolean;
  threadCatalog?: PromptThreadCatalog;
  driveCatalog?: PromptDriveCatalog;
  extensionCatalog?: PromptExtensionCatalog;
  slashCommands?: PromptSlashCommands;
  computerCatalog?: PromptComputerCatalog;
  onInsert(text: string, replaceBefore: number): void;
  onRestoreFocus(): void;
  /** Like `onRestoreFocus`, but leaves the caret where it was. */
  onRestoreCaret(): void;
}

const MANAGE_PROMPTS_FOOTER_COMMAND: PromptSlashCommand = {
  id: MANAGE_PROMPTS_SLASH_COMMAND_ID,
  name: MANAGE_PROMPTS_SLASH_COMMAND_ID,
  description: "",
  inputHint: "",
  kind: "manage-prompts",
};

const CREATE_WORKFLOW_COMMAND: PromptSlashCommand = {
  name: "create-workflow",
  description: "",
  inputHint: "",
  kind: "create-workflow",
};

const EMPTY_MENTION_EXPANDED = new Set<PromptMentionSectionId>();
const EMPTY_SLASH_EXPANDED = new Set<PromptSlashSectionId>();

/** Owns palette visibility, unified section state, keyboard navigation and control-plane catalog triggers. */
export function usePromptPalettes({
  value,
  beforeCursor,
  disabled,
  slashCommands,
  computerCatalog,
  onInsert: insertDraft,
  onRestoreFocus,
  onRestoreCaret,
}: UsePromptPalettesOptions) {
  const id = useId();
  const { t } = useDokodI18n();
  const paletteRef = useRef<HTMLDivElement>(null);
  const beforeCursorRef = useRef(beforeCursor);
  beforeCursorRef.current = beforeCursor;
  const { prompts: quickPrompts } = useQuickPrompts();
  const allPromptTemplates = useMemo(() => getQuickPromptTemplates(t), [t]);
  const featuredPromptTemplates = useMemo(
    () => getFeaturedSlashPromptTemplates(t),
    [t],
  );
  const hasUserPrompts = quickPrompts.length > 0;
  const [focused, setFocused] = useState(false);
  const [dismissed, setDismissed] = useState<DismissedAnchor | null>(null);
  // Opened from the toolbar button with nothing typed; the draft holds no trigger character.
  const [buttonTrigger, setButtonTrigger] = useState<ComposerButtonTrigger | null>(null);
  // Opened from the toolbar button on existing text: show it even with no match.
  const [reopened, setReopened] = useState<DismissedAnchor | null>(null);
  const [highlight, setHighlight] = useState({ key: "", index: 0, explicit: false });
  // Kept by ID so a directory refresh never moves the row the user is on.
  const [pickedComputer, setPickedComputer] = useState({ query: "", computerId: "" });
  const [workspaceTab, setWorkspaceTab] = useState<"once" | "fixed">("once");
  const [workspaceStart, setWorkspaceStart] = useState<{ readonly folder?: PromptFolder }>();
  const workspaceControls = useRef<WorkspacePaletteControls>(null);
  const [expandedMentionGroups, setExpandedMentionGroups] = useState<
    ReadonlySet<PromptMentionSectionId>
  >(EMPTY_MENTION_EXPANDED);
  const [expandedSlashGroups, setExpandedSlashGroups] = useState<
    ReadonlySet<PromptSlashSectionId>
  >(EMPTY_SLASH_EXPANDED);
  const [promptLibraryOpen, setPromptLibraryOpen] = useState(false);
  const [promptLibraryMounted, setPromptLibraryMounted] = useState(false);
  const [promptLibraryMode, setPromptLibraryMode] = useState<
    QuickPromptLibraryEntryMode | undefined
  >(undefined);

  // Kept after closing so the title does not go blank during the exit animation.
  const [workflowToDelete, setWorkflowToDelete] = useState<PromptSlashCommand | null>(null);
  const [deleteWorkflowOpen, setDeleteWorkflowOpen] = useState(false);
  const deleteWorkflowOpenRef = useRef(false);
  const [deletingWorkflow, setDeletingWorkflow] = useState(false);

  const hasSlash = Boolean(slashCommands);
  const hasComputers = Boolean(computerCatalog && computerCatalog.items.length > 0);
  const hasMentions = hasSlash;

  const typedTrigger =
    (hasMentions ? promptMentionTrigger(beforeCursor) : null) ??
    (slashCommands || hasComputers ? promptSlashTrigger(beforeCursor) : null);
  const openedTrigger = buttonTrigger
    ? resolveComposerButtonTrigger(buttonTrigger, beforeCursor)
    : null;
  const activeTrigger = openedTrigger ?? typedTrigger;
  const mentionTrigger = activeTrigger?.prefix === "@" ? activeTrigger : null;
  const slashTrigger = activeTrigger && activeTrigger.prefix !== "@" ? activeTrigger : null;

  const buttonTriggerEnded = buttonTrigger !== null && openedTrigger === null;
  useEffect(() => {
    if (buttonTriggerEnded) setButtonTrigger(null);
  }, [buttonTriggerEnded]);

  // Moving the caret over existing text must not turn that text into the filter.
  const onCaretMoved = useCallback((nextBeforeCursor: string) => {
    setButtonTrigger((prev) =>
      prev && prev.beforeCursor !== nextBeforeCursor ? null : prev,
    );
  }, []);

  const onInsert = (text: string, replaceBefore: number) => {
    setButtonTrigger(null);
    if (text || replaceBefore > 0) insertDraft(text, replaceBefore);
  };

  useEffect(() => {
    if (
      dismissed &&
      (!activeTrigger ||
        activeTrigger.prefix !== dismissed.prefix ||
        activeTrigger.start !== dismissed.start)
    ) {
      setDismissed(null);
    }
  }, [activeTrigger?.prefix, activeTrigger?.start, dismissed]);

  useEffect(() => {
    if (
      reopened &&
      (activeTrigger?.prefix !== reopened.prefix || activeTrigger.start !== reopened.start)
    ) {
      setReopened(null);
    }
  }, [activeTrigger?.prefix, activeTrigger?.start, reopened]);

  const isDismissed =
    !!dismissed &&
    !!activeTrigger &&
    activeTrigger.prefix === dismissed.prefix &&
    activeTrigger.start === dismissed.start;

  const mentionOpen = !disabled && focused && !!mentionTrigger && !isDismissed;
  const mentionQuery = mentionTrigger?.query ?? "";

  const computerTriggerActive =
    !disabled &&
    focused &&
    !mentionOpen &&
    hasComputers &&
    slashTrigger?.prefix === "/" &&
    !isDismissed;
  const folderSource = computerCatalog?.folders;
  const matchedComputers: PromptComputerMention[] = computerTriggerActive
    ? filterPromptComputerMentions(computerCatalog!.items, slashTrigger!.query)
    : [];
  if (folderSource) {
    // Both tabs and keyboard navigation share this filtered copy, in directory order within each kind.
    matchedComputers.sort((a, b) => Number(a.computerKind === "local") - Number(b.computerKind === "local"));
  }
  const pickingFolder = Boolean(folderSource) && workspaceTab === "fixed";
  const computerOpen =
    computerTriggerActive &&
    (matchedComputers.length > 0 || openedTrigger !== null || pickingFolder);
  const clearComputerQuery = () => {
    const length = slashTrigger?.query.length ?? 0;
    if (length > 0) insertDraft("", length);
  };

  const skillOnlyTrigger =
    slashTrigger?.prefix === "$" || (slashTrigger !== null && !slashTrigger.atStart);
  const isDollarTrigger = slashTrigger?.prefix === "$";
  const slashCandidate =
    !disabled &&
    focused &&
    !mentionOpen &&
    !!slashCommands &&
    slashTrigger !== null &&
    !isDismissed &&
    (slashTrigger.prefix === "/"
      ? !hasComputers && (slashTrigger.atStart || !!slashCommands.supportsInlineSkills)
      : !!slashCommands.supportsInlineSkills);

  useEffect(() => {
    if (!mentionOpen && expandedMentionGroups.size > 0) {
      setExpandedMentionGroups(EMPTY_MENTION_EXPANDED);
    }
  }, [mentionOpen, expandedMentionGroups.size]);

  const toSlashPromptItem = (
    prompt: QuickPromptItem,
    isExample: boolean,
  ): PromptSlashCommand => ({
    id: prompt.id,
    name: prompt.id,
    label: prompt.title,
    description: summarizeQuickPromptContent(prompt.content),
    inputHint: "",
    content: prompt.content,
    kind: "prompt",
    ...(isExample ? { isExample: true } : {}),
  });

  const mentionSlashActive = mentionOpen && hasSlash;
  const matchedMentionPrompts: readonly PromptSlashCommand[] =
    mentionSlashActive && hasUserPrompts
      ? filterQuickPrompts(quickPrompts, mentionQuery).map((prompt) =>
          toSlashPromptItem(prompt, false),
        )
      : [];
  const featuredMentionTemplates: readonly PromptSlashCommand[] =
    mentionSlashActive && !hasUserPrompts
      ? featuredPromptTemplates.map((template) =>
          toSlashPromptItem(template, true),
        )
      : [];
  const matchedMentionTemplates: readonly PromptSlashCommand[] =
    mentionSlashActive && !hasUserPrompts && mentionQuery.trim().length > 0
      ? filterSlashPromptTemplates(allPromptTemplates, mentionQuery).map(
          (template) => ({
            ...toSlashPromptItem(template, true),
            ...(template.description ? { description: template.description } : {}),
          }),
        )
      : [];
  const visibleMentionPrompts: readonly PromptSlashCommand[] = mentionSlashActive
    ? buildVisiblePromptSlashItems({
        prompts: matchedMentionPrompts,
        hasUserPrompts,
        featuredTemplates: featuredMentionTemplates,
        matchedTemplates: matchedMentionTemplates,
        query: mentionQuery,
        canManagePrompts: true,
      })
    : [];
  // `@` holds Prompts and Skills only; system commands live in `/`.
  const filteredMentionSlashCommands = mentionSlashActive
    ? filterPromptSlashCommands(
        slashCommands!.commands,
        mentionQuery,
        false,
      )
    : [];
  const visibleMentionSkills = filteredMentionSlashCommands.filter(
    (command) => command.kind === "skill",
  );
  const showMentionManagePromptsFooter =
    mentionSlashActive &&
    shouldShowPromptSlashManageFooter({
      canManagePrompts: true,
      promptItems: visibleMentionPrompts,
    });

  const mentionSections = mentionOpen
    ? buildUnifiedMentionSections({
        promptItems: visibleMentionPrompts,
        mySkills: visibleMentionSkills,
        query: mentionQuery,
        expandedGroups: expandedMentionGroups,
      })
    : [];
  const mentionNavEntries = flattenMentionNavEntries(mentionSections);

  const matchedSlashPrompts: readonly PromptSlashCommand[] =
    slashCandidate && !isDollarTrigger && hasUserPrompts
      ? filterQuickPrompts(quickPrompts, slashTrigger!.query).map((prompt) =>
          toSlashPromptItem(prompt, false),
        )
      : [];
  const featuredSlashTemplates: readonly PromptSlashCommand[] =
    slashCandidate && !isDollarTrigger && !hasUserPrompts
      ? featuredPromptTemplates.map((template) =>
          toSlashPromptItem(template, true),
        )
      : [];
  const matchedSlashTemplates: readonly PromptSlashCommand[] =
    slashCandidate &&
    !isDollarTrigger &&
    !hasUserPrompts &&
    slashTrigger!.query.trim().length > 0
      ? filterSlashPromptTemplates(allPromptTemplates, slashTrigger!.query).map(
          (template) => ({
            ...toSlashPromptItem(template, true),
            ...(template.description ? { description: template.description } : {}),
          }),
        )
      : [];
  const visibleSlashPrompts: readonly PromptSlashCommand[] =
    slashCandidate && !isDollarTrigger
      ? buildVisiblePromptSlashItems({
          prompts: matchedSlashPrompts,
          hasUserPrompts,
          featuredTemplates: featuredSlashTemplates,
          matchedTemplates: matchedSlashTemplates,
          query: slashTrigger!.query,
          canManagePrompts: true,
        })
      : [];
  const filteredSlashCommands = slashCandidate
    ? filterPromptSlashCommands(
        slashCommands!.commands,
        slashTrigger!.query,
        !skillOnlyTrigger,
      )
    : [];
  // `$` offers Workflows only; the account's own Skills are in `@`.
  const visibleSlashSkills = filteredSlashCommands.filter(
    (command) => command.kind === (isDollarTrigger ? "workflow" : "skill"),
  );
  const visibleSlashBuiltinSkills = filteredSlashCommands.filter(
    (command) => command.kind === "builtin-skill",
  );
  const visibleSlashNativeCommands = filteredSlashCommands.filter(
    (command) =>
      command.kind !== "skill" &&
      command.kind !== "workflow" &&
      command.kind !== "builtin-skill",
  );

  // Always show the `/` palette (including Prompts / Skills empty states) whenever triggered;
  // `$` with a query mid-sentence stays scoped to matching Workflows or active loading,
  // unless its button opened it: then it stays until dismissed, so Enter cannot send.
  const slashOpen =
    slashCandidate &&
    (!isDollarTrigger ||
      slashTrigger!.atStart ||
      slashTrigger!.query === "" ||
      reopened !== null ||
      openedTrigger !== null ||
      visibleSlashBuiltinSkills.length > 0 ||
      visibleSlashSkills.length > 0 ||
      Boolean(slashCommands?.skillsLoading));

  useEffect(() => {
    if (!slashOpen && expandedSlashGroups.size > 0) {
      setExpandedSlashGroups(EMPTY_SLASH_EXPANDED);
    }
  }, [slashOpen, expandedSlashGroups.size]);

  const canCreateWorkflow =
    slashOpen && isDollarTrigger && Boolean(slashCommands?.onCreateWorkflow);
  // "Create Workflow" closes the user's own group; without that group it is the pinned footer.
  const createWorkflowInList = canCreateWorkflow && visibleSlashSkills.length > 0;
  const slashSections = slashOpen
    ? buildUnifiedSlashSections({
        promptItems: visibleSlashPrompts,
        builtinSkills: visibleSlashBuiltinSkills,
        mySkills: createWorkflowInList
          ? [...visibleSlashSkills, CREATE_WORKFLOW_COMMAND]
          : visibleSlashSkills,
        commandItems: visibleSlashNativeCommands,
        query: slashTrigger?.query ?? "",
        isDollarTrigger,
        expandedGroups: expandedSlashGroups,
      })
    : [];

  const showManagePromptsFooter =
    slashOpen &&
    !isDollarTrigger &&
    shouldShowPromptSlashManageFooter({
      canManagePrompts: true,
      promptItems: visibleSlashPrompts,
    });
  const hasNavigablePromptsManageFooter =
    showManagePromptsFooter && slashSections.length > 0;
  const showCreateWorkflowFooter = canCreateWorkflow && !createWorkflowInList;
  const slashNavEntries = slashOpen
    ? flattenSlashNavEntries(
        slashSections,
        hasNavigablePromptsManageFooter
          ? MANAGE_PROMPTS_FOOTER_COMMAND
          : showCreateWorkflowFooter
            ? CREATE_WORKFLOW_COMMAND
            : undefined,
      )
    : [];

  const slashLoading = isDollarTrigger
    ? (slashCommands?.skillsLoading ?? !!slashCommands?.loading)
    : Boolean(slashCommands?.loading || slashCommands?.skillsLoading);
  const slashKnown = isDollarTrigger
    ? (slashCommands?.skillsKnown ?? !!slashCommands?.known)
    : Boolean(slashCommands?.known || slashCommands?.skillsKnown);
  const slashError = isDollarTrigger
    ? (slashCommands?.skillsError ?? "")
    : (slashCommands?.error || slashCommands?.skillsError || "");

  const key = mentionOpen
    ? `mention:${mentionQuery}`
    : computerOpen
      ? `computer:${slashTrigger?.query ?? ""}`
      : `slash:${slashTrigger?.prefix ?? "/"}:${slashTrigger?.atStart ? "start" : "inline"}:${slashTrigger?.query ?? ""}`;
  const count = mentionOpen
    ? mentionNavEntries.length
    : computerOpen
      ? matchedComputers.length
      : slashNavEntries.length;
  const hasExplicitSelection = highlight.key === key && highlight.explicit;
  const computerQuery = slashTrigger?.query ?? "";
  const pickedComputerIndex =
    computerOpen && pickedComputer.query === computerQuery
      ? matchedComputers.findIndex((item) => item.computerId === pickedComputer.computerId)
      : -1;
  const rememberedPalette = mentionOpen ? "@" : slashOpen && isDollarTrigger ? "$" : null;
  const rememberedChoice = useMemo(
    () => (rememberedPalette ? recallPaletteChoice(rememberedPalette) : ""),
    [rememberedPalette],
  );
  // Only the unfiltered list starts on the last choice; a filtered one starts on its best match.
  const rememberedIndex =
    !rememberedChoice || (mentionOpen ? mentionQuery : slashTrigger?.query)
      ? -1
      : mentionOpen
        ? mentionNavEntries.findIndex(
            (entry) =>
              entry.kind === "item" && promptMentionItemKey(entry.item) === rememberedChoice,
          )
        : slashNavEntries.findIndex(
            (entry) =>
              entry.kind === "item" && promptSlashItemKey(entry.item) === rememberedChoice,
          );
  const index = computerOpen
    ? pickedComputerIndex >= 0
      ? pickedComputerIndex
      : computerQuery
        ? 0
        : defaultPromptComputerIndex(
            matchedComputers,
            computerCatalog?.lastComputerId ?? "",
            mentionedComputerIds(value),
          )
    : highlight.key === key
      ? Math.max(0, Math.min(highlight.index, count - 1))
      : Math.max(0, rememberedIndex);
  const slashOnlyAction =
    slashOpen &&
    slashNavEntries.length === 1 &&
    slashNavEntries[0]?.kind === "item" &&
    (slashNavEntries[0].item.kind === "manage-prompts" ||
      slashNavEntries[0].item.kind === "create-workflow");
  const manageFooterHighlighted =
    !mentionOpen &&
    !computerOpen &&
    hasNavigablePromptsManageFooter &&
    index === slashNavEntries.length - 1;
  const createWorkflowHighlighted =
    showCreateWorkflowFooter &&
    index === slashNavEntries.length - 1 &&
    (!slashOnlyAction || hasExplicitSelection);
  const highlightedMentionKey =
    mentionOpen && count > 0 ? (mentionNavEntries[index]?.key ?? null) : null;
  const highlightedComputerKey =
    computerOpen && count > 0
      ? promptComputerItemKey(matchedComputers[index]!)
      : null;
  const highlightedSlashKey =
    slashOpen &&
    count > 0 &&
    !manageFooterHighlighted &&
    !createWorkflowHighlighted &&
    !(slashOnlyAction && !hasExplicitSelection)
      ? (slashNavEntries[index]?.key ?? null)
      : null;

  const onComputerOpen = useRef(computerCatalog?.onOpen);
  onComputerOpen.current = computerCatalog?.onOpen;
  useEffect(() => {
    if (computerOpen) {
      onComputerOpen.current?.();
    } else {
      setPickedComputer((prev) => (prev.computerId ? { query: "", computerId: "" } : prev));
      setWorkspaceTab("once");
      setWorkspaceStart(undefined);
    }
  }, [computerOpen]);

  // Control-plane catalog triggers: never wake sandboxes.
  const slashOpenMode: "/" | "$" | null = slashCandidate
    ? skillOnlyTrigger
      ? "$"
      : "/"
    : mentionSlashActive
      ? "/"
      : null;
  const onSlashOpen = useRef(slashCommands?.onOpen);
  onSlashOpen.current = slashCommands?.onOpen;
  useEffect(() => {
    if (slashOpenMode) {
      onSlashOpen.current?.(slashOpenMode);
    }
  }, [slashOpenMode, slashCommands?.selectionKey]);

  useEffect(() => {
    if ((!slashOpen || isDollarTrigger) && !mentionSlashActive) return;
    preloadQuickPromptLibraryModal();
  }, [slashOpen, isDollarTrigger, mentionSlashActive]);

  const expandMentionGroup = (groupId: PromptMentionSectionId) => {
    setExpandedMentionGroups((prev) => {
      if (prev.has(groupId)) return prev;
      const next = new Set(prev);
      next.add(groupId);
      return next;
    });
  };

  const expandSlashGroup = (groupId: PromptSlashSectionId) => {
    setExpandedSlashGroups((prev) => {
      if (prev.has(groupId)) return prev;
      const next = new Set(prev);
      next.add(groupId);
      return next;
    });
  };

  const move = (delta: 1 | -1) => {
    if (count <= 0) return;
    if (computerOpen) {
      const next = matchedComputers[movePromptHighlight(index, count, delta)]!;
      setPickedComputer({ query: computerQuery, computerId: next.computerId });
      return;
    }
    if (slashOnlyAction && !hasExplicitSelection) {
      setHighlight({ key, index: 0, explicit: true });
      return;
    }
    setHighlight({
      key,
      index: movePromptHighlight(index, count, delta),
      explicit: true,
    });
  };

  const openPromptLibrary = (mode?: QuickPromptLibraryEntryMode) => {
    preloadQuickPromptLibraryModal();
    setPromptLibraryMode(mode);
    setPromptLibraryMounted(true);
    setPromptLibraryOpen(true);
  };

  const chooseQuickPromptFromModal = (prompt: QuickPromptItem) => {
    const currentMention = promptMentionTrigger(beforeCursorRef.current);
    const currentSlash = !currentMention
      ? promptSlashTrigger(beforeCursorRef.current)
      : null;
    const replaceBefore = currentMention
      ? currentMention.length
      : currentSlash
        ? currentSlash.length
        : 0;
    onInsert(prompt.content, replaceBefore);
    setPromptLibraryOpen(false);
  };

  const chooseMention = (item: PromptMentionItem) => {
    if (!mentionTrigger || beforeCursorRef.current !== beforeCursor) return;
    if (isPromptMentionSlashItem(item)) {
      if (item.kind === "manage-prompts") {
        if (mentionTrigger.query.trim().length === 0) {
          onInsert("", mentionTrigger.length);
        }
        close();
        openPromptLibrary();
        return;
      }
      rememberPaletteChoice("@", promptMentionItemKey(item));
      if (item.kind === "prompt") {
        playUiSound("tick");
      }
      if (item.kind === "skill" && item.insertText === undefined) {
        onInsert(promptForSlashCommand(item, "/").trimEnd(), mentionTrigger.length);
        return;
      }
      onInsert(promptForSlashCommand(item, "/"), mentionTrigger.length);
      return;
    }
    onInsert(promptMentionMarkdown(item), mentionTrigger.length);
  };

  const chooseCommand = (command: PromptSlashCommand) => {
    if (!slashTrigger || beforeCursorRef.current !== beforeCursor) return;
    if (command.kind === "create-workflow") {
      // Clear the `$` first: doko's draft may be this very composer.
      onInsert("", slashTrigger.length);
      close();
      slashCommands?.onCreateWorkflow?.();
      return;
    }
    if (command.kind === "manage-prompts") {
      const replaceBefore = slashTriggerReplaceLengthForManagePrompts(slashTrigger);
      if (replaceBefore > 0) {
        onInsert("", replaceBefore);
      }
      close();
      openPromptLibrary();
      return;
    }
    if (slashTrigger.prefix === "$") {
      rememberPaletteChoice("$", promptSlashItemKey(command));
    }
    if (command.kind === "prompt") {
      playUiSound("tick");
    }
    if (
      (command.kind === "builtin-skill" ||
        command.kind === "skill" ||
        command.kind === "workflow") &&
      command.insertText === undefined
    ) {
      // Omit trailing space so DraftInputRich inserts an atomic skill chip and
      // applies the exact same leading/trailing spacing rules as `@` mentions.
      onInsert(
        promptForSlashCommand(command, slashTrigger.prefix).trimEnd(),
        slashTrigger.length,
      );
      return;
    }
    onInsert(promptForSlashCommand(command, slashTrigger.prefix), slashTrigger.length);
  };

  const editWorkflow = (command: PromptSlashCommand) => {
    if (!slashTrigger || beforeCursorRef.current !== beforeCursor) return;
    onInsert("", slashTrigger.length);
    close();
    slashCommands?.onEditWorkflow?.(command);
  };

  const closeDeleteWorkflow = () => {
    deleteWorkflowOpenRef.current = false;
    setDeleteWorkflowOpen(false);
    onRestoreCaret();
  };

  const confirmDeleteWorkflow = async () => {
    if (!workflowToDelete || deletingWorkflow) return;
    setDeletingWorkflow(true);
    try {
      await slashCommands?.onDeleteWorkflow?.(workflowToDelete);
    } finally {
      setDeletingWorkflow(false);
      // The highlighted row is gone; do not let its index land on "create Workflow".
      setHighlight({ key: "", index: 0, explicit: false });
      closeDeleteWorkflow();
    }
  };

  const chooseComputer = (item: PromptComputerMention) => {
    if (!slashTrigger || beforeCursorRef.current !== beforeCursor) return;
    playUiSound("detent");
    onInsert(
      createComputerMentionMarkdown({
        computerId: item.computerId,
        label: item.name,
      }),
      slashTrigger.length,
    );
  };

  /** Shows the "Fixed workspace" tab of the palette being opened, inside `folder` when given. */
  const openFixedWorkspace = (folder?: PromptFolder) => {
    setWorkspaceTab("fixed");
    setWorkspaceStart({ folder });
  };

  const close = () => {
    setReopened(null);
    setButtonTrigger(null);
    if (typedTrigger) {
      setDismissed({ prefix: typedTrigger.prefix, start: typedTrigger.start });
    }
  };

  const openFromButton = (trigger: ComposerButtonTrigger) => {
    setFocused(true);
    setDismissed(null);
    setReopened(null);
    setButtonTrigger(trigger);
  };

  const reopen = () => {
    setFocused(true);
    setDismissed(null);
    setButtonTrigger(null);
    if (typedTrigger) {
      setReopened({ prefix: typedTrigger.prefix, start: typedTrigger.start });
    }
  };

  const open = mentionOpen || computerOpen || slashOpen;
  const activePalette: "@" | "$" | "/" | null = mentionOpen
    ? "@"
    : computerOpen
      ? "/"
      : slashOpen
        ? slashTrigger!.prefix
        : null;

  useEffect(() => {
    if (!open) {
      setHighlight((prev) =>
        prev.key ? { key: "", index: 0, explicit: false } : prev,
      );
    }
  }, [open]);

  const activateHighlighted = (isEnter: boolean): boolean => {
    if (mentionOpen) {
      const entry = mentionNavEntries[index];
      if (entry?.kind === "expand") {
        expandMentionGroup(entry.groupId);
        return true;
      }
      if (entry?.kind === "item") {
        chooseMention(entry.item);
        return true;
      }
      return hasSlash && slashLoading;
    }

    if (computerOpen) {
      const item = matchedComputers[index];
      if (!item) return false;
      chooseComputer(item);
      return true;
    }

    if (slashOpen) {
      const entry = slashNavEntries[index];
      if (entry?.kind === "expand") {
        expandSlashGroup(entry.groupId);
        return true;
      }
      if (entry?.kind === "item") {
        const decision = resolveSlashPaletteEnter({
          items: [entry.item],
          selectedIndex: 0,
          hasExplicitSelection,
        });
        if (decision.action === "select" && decision.item) {
          chooseCommand(decision.item);
          return true;
        }
      }
      if (
        shouldInterceptSlashPaletteEnter({
          activeItemCount: 0,
          loading: slashLoading,
        })
      ) {
        return true;
      }
      if (isEnter) {
        // No matched slash candidate (or an unhighlighted lone action row):
        // dismiss the palette and let bare Enter submit the message normally.
        close();
      }
      return false;
    }

    return false;
  };

  const onKeyDown = (event: KeyboardEvent): boolean => {
    if (!open || isImeKeyboardEvent(event)) return false;
    if (event.metaKey || event.ctrlKey || event.altKey) return false;
    if (computerOpen && workspaceControls.current?.onKeyDown(event)) {
      event.preventDefault();
      return true;
    }

    if (event.key === "Escape" && !event.shiftKey) {
      close();
    } else if ((event.key === "ArrowDown" || event.key === "ArrowUp") && !event.shiftKey) {
      if (count <= 0) return false;
      move(event.key === "ArrowDown" ? 1 : -1);
    } else if (event.key === "Tab" && !event.shiftKey) {
      if (!activateHighlighted(false)) return false;
    } else if (event.key === "Enter" && !event.shiftKey) {
      if (event.repeat) {
        event.preventDefault();
        return true;
      }
      if (!activateHighlighted(true)) {
        // Opened from the button: Enter answers the palette and never sends the draft.
        if (!openedTrigger) return false;
        close();
      }
    } else {
      return false;
    }

    event.preventDefault();
    return true;
  };

  const onFocusChange = (nextFocused: boolean, relatedTarget?: EventTarget | null) => {
    if (nextFocused) {
      setFocused(true);
      setDismissed(null);
      return;
    }
    if (
      relatedTarget instanceof Node &&
      (paletteRef.current?.contains(relatedTarget) ||
        (relatedTarget instanceof Element &&
          Boolean(
            relatedTarget.closest(
              '[data-composer-palette-portal="true"], [data-composer-palette-trigger], .dokod-home-task-peek, .dokod-home-task-peek__deliverable-preview, .dokod-home-task-peek__followup-popover, [data-interaction-boundary="task-peek-overlay"], .drive-lightbox-shell, .drive-lightbox-overlay',
            ),
          )))
    ) {
      return;
    }
    // The palette stays behind the delete confirmation, so the list is there afterwards.
    if (deleteWorkflowOpenRef.current) return;
    setFocused(false);
    setButtonTrigger(null);
  };

  const highlightComputer = (entryKey: string) => {
    const next = matchedComputers.find((item) => promptComputerItemKey(item) === entryKey);
    if (next) setPickedComputer({ query: computerQuery, computerId: next.computerId });
  };

  const palette = (
    <>
      {open ? (
        <div
          ref={paletteRef}
          data-composer-palette="true"
          data-testid="composer-palette"
          className={`chat-palette ${mentionOpen ? "chat-palette--mention" : "chat-palette--slash"}${slashOpen && isDollarTrigger ? " chat-palette--workflow" : ""}`}
          onMouseDown={(event) => event.preventDefault()}
        >
          {mentionOpen ? (
            <PromptMentionPalette
              id={id}
              sections={mentionSections}
              hasSlash={hasSlash}
              hasUserPrompts={hasUserPrompts}
              showManagePromptsFooter={showMentionManagePromptsFooter}
              slashLoading={slashLoading}
              slashError={slashError}
              onRefreshSlash={
                slashCommands ? () => slashCommands.onRefresh("/") : undefined
              }
              onOpenPromptLibrary={hasSlash ? openPromptLibrary : undefined}
              onPreloadPromptLibrary={
                hasSlash ? preloadQuickPromptLibraryModal : undefined
              }
              onManageSkills={slashCommands?.onManageSkills}
              onRestoreFocus={onRestoreFocus}
              query={mentionQuery}
              highlightedKey={highlightedMentionKey}
              onHighlightKey={(entryKey) => {
                const next = mentionNavEntries.findIndex((entry) => entry.key === entryKey);
                if (next >= 0) setHighlight({ key, index: next, explicit: true });
              }}
              onExpandGroup={expandMentionGroup}
              onSelect={chooseMention}
              onMove={move}
              onDismiss={close}
            />
          ) : computerOpen && folderSource ? (
            <folderSource.Palette
              ref={workspaceControls}
              id={id}
              source={folderSource}
              computers={computerCatalog!.items}
              items={matchedComputers}
              OverloadStatus={computerCatalog?.OverloadStatus}
              TaskCount={computerCatalog?.TaskCount}
              query={computerQuery}
              tab={workspaceTab}
              onTab={setWorkspaceTab}
              start={workspaceStart}
              onClearQuery={clearComputerQuery}
              onPinned={() => {
                playUiSound("detent");
                onInsert("", slashTrigger?.length ?? 0);
                close();
              }}
              highlightedKey={highlightedComputerKey}
              onHighlightKey={highlightComputer}
              onSelect={chooseComputer}
              onMove={move}
              onOpenPreferences={computerCatalog?.onOpenPreferences}
              onPreloadPreferences={computerCatalog?.onPreloadPreferences}
              onDismiss={close}
            />
          ) : computerOpen ? (
            <PromptComputerPalette
              id={id}
              items={matchedComputers}
              OverloadStatus={computerCatalog?.OverloadStatus}
              TaskCount={computerCatalog?.TaskCount}
              query={slashTrigger?.query ?? ""}
              highlightedKey={highlightedComputerKey}
              onHighlightKey={highlightComputer}
              onSelect={chooseComputer}
              onMove={move}
              onOpenPreferences={computerCatalog?.onOpenPreferences}
              onPreloadPreferences={computerCatalog?.onPreloadPreferences}
              onDismiss={close}
            />
          ) : (
            <PromptSlashPalette
              id={id}
              sections={slashSections}
              isDollarTrigger={isDollarTrigger}
              hasUserPrompts={hasUserPrompts}
              showManagePromptsFooter={showManagePromptsFooter}
              query={slashTrigger?.query ?? ""}
              known={slashKnown}
              loading={slashLoading}
              error={slashError}
              prefix={slashTrigger?.prefix ?? "/"}
              highlightedKey={highlightedSlashKey}
              manageFooterHighlighted={manageFooterHighlighted}
              onHighlightKey={(entryKey) => {
                const next = slashNavEntries.findIndex((entry) => entry.key === entryKey);
                if (next >= 0) setHighlight({ key, index: next, explicit: true });
              }}
              onHighlightManageFooter={
                hasNavigablePromptsManageFooter
                  ? () =>
                      setHighlight({
                        key,
                        index: slashNavEntries.length - 1,
                        explicit: true,
                      })
                  : undefined
              }
              createWorkflowHighlighted={createWorkflowHighlighted}
              onHighlightCreateWorkflow={() =>
                setHighlight({ key, index: slashNavEntries.length - 1, explicit: true })
              }
              onCreateWorkflow={
                showCreateWorkflowFooter
                  ? () => chooseCommand(CREATE_WORKFLOW_COMMAND)
                  : undefined
              }
              onEditWorkflow={slashCommands!.onEditWorkflow ? editWorkflow : undefined}
              onDeleteWorkflow={
                slashCommands!.onDeleteWorkflow
                  ? (command) => {
                      deleteWorkflowOpenRef.current = true;
                      setWorkflowToDelete(command);
                      setDeleteWorkflowOpen(true);
                    }
                  : undefined
              }
              onExpandGroup={expandSlashGroup}
              onSelect={chooseCommand}
              onMove={move}
              onRefresh={() =>
                slashCommands!.onRefresh(skillOnlyTrigger ? "$" : "/")
              }
              onRestoreFocus={onRestoreFocus}
              onOpenPromptLibrary={openPromptLibrary}
              onPreloadPromptLibrary={preloadQuickPromptLibraryModal}
              onManageSkills={slashCommands!.onManageSkills}
              onDismiss={close}
            />
          )}
        </div>
      ) : null}
      {workflowToDelete ? (
        <ConfirmationDialog
          open={deleteWorkflowOpen}
          onOpenChange={(nextOpen) => {
            if (!nextOpen && !deletingWorkflow) closeDeleteWorkflow();
          }}
          title={t("common.chat.composer.slash.workflow.deleteTitle", {
            name: workflowToDelete.label || workflowToDelete.name,
          })}
          description={t("common.chat.composer.slash.workflow.deleteDesc")}
          cancelLabel={t("common.actions.cancel")}
          confirmLabel={
            deletingWorkflow ? t("common.actions.deleting") : t("common.actions.delete")
          }
          confirmBusy={deletingWorkflow}
          tone="destructive"
          onConfirm={() => void confirmDeleteWorkflow()}
        />
      ) : null}
      {promptLibraryMounted ? (
        <OverlayErrorBoundary open={promptLibraryOpen} onDismiss={() => setPromptLibraryOpen(false)}>
          <Suspense fallback={null}>
            <LazyQuickPromptLibraryModal
              open={promptLibraryOpen}
              initialMode={promptLibraryMode}
              onOpenChange={setPromptLibraryOpen}
              onSelectPrompt={chooseQuickPromptFromModal}
              onCloseRestoreFocus={onRestoreFocus}
            />
          </Suspense>
        </OverlayErrorBoundary>
      ) : null}
    </>
  );

  return {
    open,
    activePalette,
    hasMentions,
    hasSlash: Boolean(slashCommands),
    dismiss: close,
    openFromButton,
    openFixedWorkspace,
    fixedWorkspaceOpen: computerOpen && pickingFolder,
    onCaretMoved,
    reopen,
    palette,
    onKeyDown,
    onFocusChange,
  };
}
