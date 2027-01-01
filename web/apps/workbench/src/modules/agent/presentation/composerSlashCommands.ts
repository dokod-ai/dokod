import { useContext, useMemo, useRef } from "react";
import { usePaneSnapshot } from "../../../shared/useVisibleSnapshot";
import { useService } from "@dokod/infra/di";
import type { PromptSlashCommand, PromptSlashCommands } from "../../../shared/chat/PromptEditor";
import { buildCuratedBuiltinSkillCommands } from "../../../shared/chat/promptSlashCommands";
import { accountSkillLabel, isWorkflowSkill } from "../../../shared/chat/workflowSkill";
import { compareLocaleStrings, useDokodI18n } from "../../../i18n";
import { IComputers } from "../../computers/contract";
import { IAgentWorkbench } from "../contract";
import { ComposerAskAssistantContext } from "./composerAskAssistantContext";

export interface NativeSlashCommandsInput {
  selectionKey: string;
  commands: readonly PromptSlashCommand[];
  known: boolean;
  loading: boolean;
  error: string;
  onOpen(): void;
  onRefresh(): void;
}

/**
 * Combines account-level installed Skills (pure control-plane read, never wakes a sandbox)
 * with optional live native Agent commands for Task composers.
 */
export function useComposerSlashCommands(
  native?: NativeSlashCommandsInput,
): PromptSlashCommands {
  const { t, locale } = useDokodI18n();
  const workbench = useService(IAgentWorkbench);
  const { accountSkills } = useService(IComputers);
  const askAssistant = useContext(ComposerAskAssistantContext);
  const skillsState = usePaneSnapshot(accountSkills.store);

  const commands = useMemo<PromptSlashCommand[]>(() => {
    const skills: PromptSlashCommand[] = [];
    const seenSkills = new Set<string>();
    for (const skill of skillsState.skills) {
      if (!skill.enabled) continue;
      const name = skill.dir.trim();
      if (!name) continue;
      const key = name.toLocaleLowerCase();
      if (seenSkills.has(key)) continue;
      seenSkills.add(key);
      skills.push({
        id: skill.id,
        name,
        label: accountSkillLabel(skill),
        description: skill.description?.trim() || "",
        inputHint: "",
        kind: isWorkflowSkill(skill) ? "workflow" : "skill",
      });
    }
    skills.sort((a, b) => compareLocaleStrings(a.label || a.name, b.label || b.name, locale));

    const builtinSkills = buildCuratedBuiltinSkillCommands({
      builtinSkills: skillsState.builtinSkills,
      translate: t,
      compareLabels: (a, b) => compareLocaleStrings(a, b, locale),
    });

    const merged: PromptSlashCommand[] = [...builtinSkills, ...skills];
    if (native) {
      for (const command of native.commands) {
        const key = command.name.trim().toLocaleLowerCase();
        if (!key || seenSkills.has(key)) continue;
        seenSkills.add(key);
        merged.push({ ...command, kind: "command" });
      }
    }
    return merged;
  }, [locale, t, skillsState.skills, skillsState.builtinSkills, native?.commands]);

  const nativeCallbacksRef = useRef({
    onOpen: native?.onOpen,
    onRefresh: native?.onRefresh,
  });
  nativeCallbacksRef.current = {
    onOpen: native?.onOpen,
    onRefresh: native?.onRefresh,
  };
  const hasNative = Boolean(native);
  const nativeSelectionKey = native?.selectionKey;
  const nativeKnown = Boolean(native?.known);
  const nativeLoading = Boolean(native?.loading);
  const nativeError = native?.error ?? "";

  return useMemo<PromptSlashCommands>(
    () => ({
      selectionKey: nativeSelectionKey ?? "account-skills",
      commands,
      known: skillsState.phase === "ready" || nativeKnown,
      loading: skillsState.phase === "loading" || nativeLoading,
      error: nativeError || skillsState.error,
      skillsKnown: skillsState.phase === "ready",
      skillsLoading: skillsState.phase === "loading",
      skillsError: skillsState.error,
      title: hasNative
        ? t("agent.composer.slashCommands.titleWithNative")
        : t("agent.composer.slashCommands.titleSkillsOnly"),
      emptyLabel: hasNative
        ? t("agent.composer.slashCommands.emptyWithNative")
        : t("agent.composer.slashCommands.emptySkillsOnly"),
      supportsInlineSkills: true,
      onOpen: (prefix = "/") => {
        void accountSkills.open();
        if (prefix === "/") nativeCallbacksRef.current.onOpen?.();
      },
      onRefresh: (prefix = "/") => {
        accountSkills.open({ force: true });
        if (prefix === "/") nativeCallbacksRef.current.onRefresh?.();
      },
      onManageSkills: () => {
        workbench.openExtensionsTab("skills");
      },
      onCreateWorkflow: askAssistant
        ? () => askAssistant(t("common.chat.composer.slash.workflow.createPrompt"))
        : undefined,
      onEditWorkflow: askAssistant
        ? (command) =>
            askAssistant(
              t("common.chat.composer.slash.workflow.editPrompt", { ref: `$${command.name}` }),
            )
        : undefined,
      onDeleteWorkflow: (command) => accountSkills.remove(command.id ?? ""),
    }),
    [
      accountSkills,
      askAssistant,
      commands,
      hasNative,
      nativeError,
      nativeKnown,
      nativeLoading,
      nativeSelectionKey,
      skillsState.error,
      skillsState.phase,
      t,
      workbench,
    ],
  );
}
