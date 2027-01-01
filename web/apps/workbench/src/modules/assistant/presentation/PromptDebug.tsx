import { useEffect, useId, useMemo, useRef, useState, type CSSProperties } from "react";
import { useSnapshot } from "valtio";
import { useService } from "@dokod/infra/di";
import { useComposedInputValue } from "@dokod/ui-react-hooks";
import { Badge } from "@dokod/ui-system/components/badge";
import { BareIconButton } from "@dokod/ui-system/components/bare-icon-button";
import { Button } from "@dokod/ui-system/components/button";
import { Checkbox } from "@dokod/ui-system/components/checkbox";
import { CopyStateIcon } from "@dokod/ui-system/components/copy-feedback";
import {
  Drawer,
  DrawerClose,
  DrawerContent,
  DrawerHeader,
  DrawerTitle,
} from "@dokod/ui-system/components/drawer";
import {
  CheckIcon,
  CollapseLinedIcon,
  CopyIcon,
  DeleteIcon,
  EditIcon,
  InspectIcon,
} from "@dokod/ui-system/icons/system-icons";
import { Input } from "@dokod/ui-system/components/input";
import { ScrollArea } from "@dokod/ui-system/components/scroll-area";
import { SegmentBar, type SegmentBarItem } from "@dokod/ui-system/components/segment-bar";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@dokod/ui-system/components/select";
import { StatusDot } from "@dokod/ui-system/components/status-dot";
import { Textarea } from "@dokod/ui-system/components/textarea";
import { useDokodI18n } from "../../../i18n";
import { modelInputView } from "../domain/model-input";
import {
  PROMPT_DEBUG_POLICY_KEYS,
  PROMPT_DEBUG_SKILL_ROOTS,
  type PromptDebugPolicyKey,
  type PromptDebugSkillDraft,
  type PromptDebugSkillRoot,
} from "../application/prompt-debug-service";
import { IAssistantPromptDebug } from "../contract";
import { ConfirmPopover } from "../../../shared/ConfirmPopover";
import { PanelLoadingSkeleton } from "../../../shared/LoadingSkeleton";
import { QuickTooltip } from "../../../shared/QuickTooltip";
import { useCopyFeedback } from "../../../shared/useCopyFeedback";
import { RIGHT_PANEL_TIERS } from "../../../shared/companionLayoutGeometry";
import { ResizableDrawerHandle, useResizableDrawerWidth } from "../../../shared/ResizableDrawerHandle";

const POLICY_LABEL_KEY = {
  router: "assistant.developer.promptDebug.policyRouter",
  development: "assistant.developer.promptDebug.policyDevelopment",
  subtask: "assistant.developer.promptDebug.policySubtask",
  guest_router: "assistant.developer.promptDebug.policyGuestRouter",
  guest_chat: "assistant.developer.promptDebug.policyGuestChat",
} as const satisfies Record<PromptDebugPolicyKey, string>;

const SKILL_ROOT_BADGE = {
  task: "accent",
  common: "warning",
  router: "default",
} as const satisfies Record<PromptDebugSkillRoot, "accent" | "warning" | "default">;

function MarkdownImportButton({
  label,
  disabled,
  onImport,
}: {
  label: string;
  disabled: boolean;
  onImport: (file: File) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  return (
    <>
      <Input
        ref={inputRef}
        type="file"
        accept=".md,.txt,text/plain,text/markdown"
        hidden
        disabled={disabled}
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          if (file) onImport(file);
          event.currentTarget.value = "";
        }}
      />
      <Button type="button" variant="outline" size="xs" disabled={disabled} onClick={() => inputRef.current?.click()}>
        {label}
      </Button>
    </>
  );
}

export function PromptDebugSettings() {
  const { t } = useDokodI18n();
  const service = useService(IAssistantPromptDebug);
  const state = useSnapshot(service.store);
  const captureLabelId = useId();
  const [resetConfirmOpen, setResetConfirmOpen] = useState(false);
  const [composingCount, setComposingCount] = useState(0);
  const disabled = !state.loaded || state.saving;

  const activePolicy = state.activePolicy;
  const activePolicyDraft = state.policies[activePolicy];
  const hasAnyOverride =
    PROMPT_DEBUG_POLICY_KEYS.some((key) => state.policies[key].enabled) || state.skills.length > 0;

  const policySegments = useMemo<ReadonlyArray<SegmentBarItem<PromptDebugPolicyKey>>>(
    () =>
      PROMPT_DEBUG_POLICY_KEYS.map((key) => ({
        value: key,
        label: t(POLICY_LABEL_KEY[key]),
        icon: state.policies[key].enabled ? <StatusDot tone="blue" size="xs" /> : undefined,
      })),
    [state.policies, t],
  );

  function handleCompositionChange(composing: boolean) {
    setComposingCount((count) => Math.max(0, count + (composing ? 1 : -1)));
  }

  return (
    <section className="flex min-w-0 flex-col gap-4" aria-label={t("assistant.developer.promptDebug.title")}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="m-0 type-small-strong">{t("assistant.developer.promptDebug.title")}</h2>
        {hasAnyOverride ? (
          <ConfirmPopover
            open={resetConfirmOpen}
            onOpenChange={setResetConfirmOpen}
            title={t("assistant.developer.promptDebug.resetAllConfirmTitle")}
            description={t("assistant.developer.promptDebug.resetAllConfirmDescription")}
            confirmLabel={t("assistant.developer.promptDebug.resetAllConfirmAction")}
            cancelLabel={t("common.cancel")}
            tone="destructive"
            confirmBusy={state.saving}
            onConfirm={() => {
              setResetConfirmOpen(false);
              void service.resetAllOverrides();
            }}
            trigger={
              <Button type="button" variant="ghost" size="xs" disabled={disabled}>
                {t("assistant.developer.promptDebug.resetAll")}
              </Button>
            }
          />
        ) : null}
      </div>

      <label className="flex items-center gap-2 type-small">
        <Checkbox
          aria-labelledby={captureLabelId}
          checked={state.captureInput}
          disabled={disabled}
          onCheckedChange={(checked) => service.changeCapture(checked === true)}
        />
        <span id={captureLabelId}>{t("assistant.developer.promptDebug.captureInput")}</span>
      </label>

      <div className="flex min-w-0 flex-col gap-2.5">
        <h3 className="m-0 type-small-strong">{t("assistant.developer.promptDebug.policySectionTitle")}</h3>
        <SegmentBar
          size="compact"
          width="auto"
          role="tablist"
          ariaLabel={t("assistant.developer.promptDebug.policySectionTitle")}
          segments={policySegments}
          value={activePolicy}
          onValueChange={(next) => service.selectPolicy(next)}
        />
        <PolicyOverrideEditor
          key={activePolicy}
          policyKey={activePolicy}
          enabled={activePolicyDraft.enabled}
          text={activePolicyDraft.text}
          disabled={disabled}
          onToggle={(enabled) => service.changePolicyOverride(activePolicy, enabled)}
          onChangeText={(text) => service.changePolicyText(activePolicy, text)}
          onImport={(file) => void service.importPolicyPrompt(activePolicy, file)}
          onCompositionChange={handleCompositionChange}
        />
      </div>

      <div className="flex min-w-0 flex-col gap-2.5 border-t border-[var(--surface-divider)] pt-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="m-0 type-small-strong">{t("assistant.developer.promptDebug.skillSectionTitle")}</h3>
          <Button type="button" variant="outline" size="xs" disabled={disabled} onClick={() => service.addSkillOverride()}>
            {t("assistant.developer.promptDebug.addSkillOverride")}
          </Button>
        </div>

        {state.skills.length === 0 ? (
          <p className="m-0 type-meta text-[var(--text-tertiary)]">{t("assistant.developer.promptDebug.skillEmptyHint")}</p>
        ) : (
          <div className="flex min-w-0 flex-col gap-2">
            {state.skills.map((skill) => (
              <SkillOverrideRow
                key={skill.id}
                skill={skill}
                disabled={disabled}
                onToggleExpand={() => service.toggleSkillExpanded(skill.id)}
                onChangeRoot={(root) => service.updateSkillRoot(skill.id, root)}
                onChangeName={(name) => service.updateSkillName(skill.id, name)}
                onChangeContent={(content) => service.updateSkillContent(skill.id, content)}
                onImport={(file) => void service.importSkillMarkdown(skill.id, file)}
                onRemove={() => service.removeSkillOverride(skill.id)}
                onCompositionChange={handleCompositionChange}
              />
            ))}
          </div>
        )}
      </div>

      {state.loading ? <PanelLoadingSkeleton label={t("assistant.developer.promptDebug.loadingConfig")} rows={2} /> : null}
      {state.error ? (
        <div className="flex flex-wrap items-center gap-2 type-small text-[var(--state-danger)]">
          <span role="alert">{state.error}</span>
          {!state.loaded ? (
            <Button type="button" variant="outline" size="xs" disabled={state.loading} onClick={() => void service.load()}>
              {t("assistant.developer.promptDebug.retry")}
            </Button>
          ) : null}
        </div>
      ) : null}

      <div
        data-dirty={state.dirty ? "true" : undefined}
        className="dokod-settings-save-bar -mx-5 mt-1 flex flex-wrap items-center justify-between gap-2 px-5 py-2.5"
      >
        <div className="min-w-0 flex-1">
          {state.dirty ? (
            <span className="inline-flex items-center gap-1.5 text-[12px] text-[var(--text-secondary)]">
              <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-[var(--save-dirty-dot)]" />
              <span>{t("assistant.taskPreference.statusDirty")}</span>
            </span>
          ) : null}
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <Button
            aria-live="polite"
            disabled={disabled || composingCount > 0 || !state.dirty}
            unsaved={!disabled && composingCount === 0 && state.dirty}
            onClick={() => void service.save()}
          >
            <CheckIcon aria-hidden size={14} />
            {state.saving
              ? t("assistant.developer.promptDebug.saving")
              : state.saved
                ? t("assistant.developer.promptDebug.saved")
                : t("assistant.developer.promptDebug.save")}
          </Button>
        </div>
      </div>
    </section>
  );
}

function PolicyOverrideEditor({
  policyKey,
  enabled,
  text,
  disabled,
  onToggle,
  onChangeText,
  onImport,
  onCompositionChange,
}: {
  policyKey: PromptDebugPolicyKey;
  enabled: boolean;
  text: string;
  disabled: boolean;
  onToggle: (enabled: boolean) => void;
  onChangeText: (text: string) => void;
  onImport: (file: File) => void;
  onCompositionChange: (composing: boolean) => void;
}) {
  const { t } = useDokodI18n();
  const overrideLabelId = useId();
  const input = useComposedInputValue({ value: text, onCommit: onChangeText });

  useEffect(() => {
    if (!input.isComposing) return;
    onCompositionChange(true);
    return () => onCompositionChange(false);
  }, [input.isComposing, onCompositionChange]);

  const roleLabel = t(POLICY_LABEL_KEY[policyKey]);

  return (
    <div className="flex min-w-0 flex-col gap-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label className="flex items-center gap-2 type-small">
          <Checkbox
            aria-labelledby={overrideLabelId}
            checked={enabled}
            disabled={disabled}
            onCheckedChange={(checked) => onToggle(checked === true)}
          />
          <span id={overrideLabelId}>
            {t("assistant.developer.promptDebug.overrideRolePrompt", { role: roleLabel })}
          </span>
        </label>
        {enabled ? (
          <MarkdownImportButton
            label={t("assistant.developer.promptDebug.importMarkdown")}
            disabled={disabled || input.isComposing}
            onImport={onImport}
          />
        ) : null}
      </div>

      {enabled ? (
        <Textarea
          aria-label={t("assistant.developer.promptDebug.rolePromptAria", { role: roleLabel })}
          className="min-h-60 resize-y font-mono type-meta"
          value={input.value}
          disabled={disabled}
          spellCheck={false}
          onChange={input.onChange}
          onCompositionStart={input.onCompositionStart}
          onCompositionEnd={input.onCompositionEnd}
          onBlur={input.onBlur}
        />
      ) : null}
    </div>
  );
}

function SkillOverrideRow({
  skill,
  disabled,
  onToggleExpand,
  onChangeRoot,
  onChangeName,
  onChangeContent,
  onImport,
  onRemove,
  onCompositionChange,
}: {
  skill: Readonly<PromptDebugSkillDraft>;
  disabled: boolean;
  onToggleExpand: () => void;
  onChangeRoot: (root: PromptDebugSkillRoot) => void;
  onChangeName: (name: string) => void;
  onChangeContent: (content: string) => void;
  onImport: (file: File) => void;
  onRemove: () => void;
  onCompositionChange: (composing: boolean) => void;
}) {
  const { t } = useDokodI18n();
  const nameInput = useComposedInputValue({ value: skill.name, onCommit: onChangeName });
  const contentInput = useComposedInputValue({ value: skill.content, onCommit: onChangeContent });
  const isComposing = nameInput.isComposing || contentInput.isComposing;

  useEffect(() => {
    if (!isComposing) return;
    onCompositionChange(true);
    return () => onCompositionChange(false);
  }, [isComposing, onCompositionChange]);

  const extraFileCount = skill.extraFiles.length;

  return (
    <div className="flex min-w-0 flex-col gap-2.5 rounded-[var(--radius-control)] border border-[var(--border-1)] bg-[var(--background-fronted)] p-3">
      <div className="flex min-w-0 items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <Badge variant={SKILL_ROOT_BADGE[skill.root]} size="sm" className="font-mono">
            {skill.root}
          </Badge>
          <span className="truncate font-mono type-small-strong">
            {skill.name.trim() || t("assistant.developer.promptDebug.unnamedSkill")}
          </span>
          {extraFileCount > 0 ? (
            <Badge variant="muted" size="sm" className="tabular-nums">
              {t("assistant.developer.promptDebug.extraFilesCount", { count: extraFileCount })}
            </Badge>
          ) : null}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <QuickTooltip label={t("assistant.developer.promptDebug.editSkill")}>
            <BareIconButton
              aria-label={t("assistant.developer.promptDebug.editSkill")}
              aria-expanded={skill.expanded}
              disabled={disabled}
              onClick={onToggleExpand}
            >
              <EditIcon aria-hidden size={14} />
            </BareIconButton>
          </QuickTooltip>
          <QuickTooltip label={t("assistant.developer.promptDebug.removeSkill")}>
            <BareIconButton
              aria-label={t("assistant.developer.promptDebug.removeSkill")}
              disabled={disabled}
              onClick={onRemove}
            >
              <DeleteIcon aria-hidden size={14} />
            </BareIconButton>
          </QuickTooltip>
        </div>
      </div>

      {skill.expanded ? (
        <div className="flex min-w-0 flex-col gap-2.5 border-t border-[var(--surface-divider)] pt-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <Select
              value={skill.root}
              disabled={disabled}
              onValueChange={(next) => onChangeRoot(next as PromptDebugSkillRoot)}
            >
              <SelectTrigger className="w-28" aria-label={t("assistant.developer.promptDebug.skillRootAria")}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {PROMPT_DEBUG_SKILL_ROOTS.map((root) => (
                  <SelectItem key={root} value={root}>
                    {root}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Input
              aria-label={t("assistant.developer.promptDebug.skillNameAria")}
              className="min-w-40 flex-1 font-mono"
              placeholder={t("assistant.developer.promptDebug.skillNamePlaceholder")}
              value={nameInput.value}
              disabled={disabled}
              spellCheck={false}
              onChange={nameInput.onChange}
              onCompositionStart={nameInput.onCompositionStart}
              onCompositionEnd={nameInput.onCompositionEnd}
              onBlur={nameInput.onBlur}
            />
            <MarkdownImportButton
              label={t("assistant.developer.promptDebug.importSkillMarkdown")}
              disabled={disabled || isComposing}
              onImport={onImport}
            />
          </div>

          <Textarea
            aria-label={t("assistant.developer.promptDebug.skillContentAria")}
            placeholder={t("assistant.developer.promptDebug.skillContentPlaceholder")}
            className="min-h-48 resize-y font-mono type-meta"
            value={contentInput.value}
            disabled={disabled}
            spellCheck={false}
            onChange={contentInput.onChange}
            onCompositionStart={contentInput.onCompositionStart}
            onCompositionEnd={contentInput.onCompositionEnd}
            onBlur={contentInput.onBlur}
          />
        </div>
      ) : null}
    </div>
  );
}

export function ModelInputPanel() {
  const { t } = useDokodI18n();
  const service = useService(IAssistantPromptDebug);
  const state = useSnapshot(service.store).input;
  const snapshot = state.snapshot;
  const view = snapshot ? modelInputView(snapshot) : null;
  const [expandedKey, setExpandedKey] = useState<string | null>(null);
  const { copied, copy: copyWithFeedback, reset: resetCopied } = useCopyFeedback({
    copiedLabel: t("assistant.developer.promptDebug.copiedJsonToast"),
    failedLabel: t("assistant.developer.promptDebug.copyFailedToast"),
  });

  useEffect(() => {
    resetCopied();
  }, [resetCopied, snapshot, state.open]);

  function copySnapshotJson(anchor: HTMLElement | null) {
    if (!snapshot) return;
    const json = JSON.stringify(snapshot, null, 2);
    void copyWithFeedback(json, { anchor });
  }

  const drawerId = useId();
  const drawerSize = useResizableDrawerWidth({
    storageKey: RIGHT_PANEL_TIERS.conversation.storageKey,
    defaultWidth: RIGHT_PANEL_TIERS.conversation.overlayDefaultWidth,
    minWidth: RIGHT_PANEL_TIERS.conversation.minWidth,
  });

  const sections: { key: string; title: string; value: unknown }[] = snapshot ? [
    { key: "system", title: t("assistant.developer.promptDebug.sectionSystem"), value: view?.system },
    { key: "messages", title: t("assistant.developer.promptDebug.sectionMessages"), value: view?.messages },
    ...(view?.tools ? [{ key: "tools", title: t("assistant.developer.promptDebug.sectionTools"), value: view.tools }] : []),
    { key: "raw", title: t("assistant.developer.promptDebug.sectionRaw"), value: snapshot },
  ] : [];

  return <Drawer modal={false} handleOnly direction="right" open={state.open} onOpenChange={open => { if (!open) service.closeInput(); }}>
    <DrawerContent
      ref={drawerSize.drawerRef}
      id={drawerId}
      withOverlay={false}
      className="dokod-detail-drawer"
      style={{ "--drawer-width": `${drawerSize.width}px` } as CSSProperties}
    >
      <ResizableDrawerHandle
        label={t("assistant.developer.promptDebug.panelTitle")}
        controls={drawerId}
        resizing={drawerSize.resizing}
        width={drawerSize.width}
        minWidth={drawerSize.minWidth}
        maxWidth={drawerSize.maxWidth}
        onToggle={() => service.closeInput()}
        onDragCollapse={() => {
          drawerSize.onResizeCancel();
          service.closeInput();
        }}
        onResizeStart={drawerSize.onResizeStart}
        onResize={drawerSize.onResize}
        onResizeEnd={drawerSize.onResizeEnd}
        onResetWidth={drawerSize.onResetWidth}
      />
      <DrawerHeader className="dokod-detail-drawer__header">
        <div className="flex min-w-0 flex-col gap-1">
          <DrawerTitle className="truncate type-body-strong">{t("assistant.developer.promptDebug.panelTitle")}</DrawerTitle>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {snapshot ? <Button variant="outline" size="xs" onClick={(event) => copySnapshotJson(event.currentTarget)}>
            <CopyStateIcon
              copied={copied}
              idleIcon={<CopyIcon aria-hidden size={14} />}
              copiedIcon={<CheckIcon aria-hidden size={14} />}
            />
            {copied ? t("assistant.developer.promptDebug.copied") : t("assistant.developer.promptDebug.copyJson")}
          </Button> : null}
          <QuickTooltip label={t("common.actions.collapse")}>
            <DrawerClose asChild>
              <BareIconButton aria-label={t("assistant.developer.promptDebug.panelCloseLabel")} title="">
                <CollapseLinedIcon aria-hidden size={15} />
              </BareIconButton>
            </DrawerClose>
          </QuickTooltip>
        </div>
      </DrawerHeader>

      <ScrollArea className="min-h-0 flex-1" scrollbarMode="native">
        <div className="dokod-detail-drawer__body">
          {state.loading ? <PanelLoadingSkeleton label={t("assistant.developer.promptDebug.loadingInput")} rows={3} /> : null}
          {state.error ? <div className="flex flex-wrap items-center gap-2 type-small text-[var(--state-danger)]">
            <span role="alert">{state.error}</span>
            {state.threadId ? <Button variant="outline" size="xs" disabled={state.loading} onClick={() => void service.openInput(state.threadId, state.runId)}>{t("assistant.developer.promptDebug.retry")}</Button> : null}
          </div> : null}
          {!state.loading && !state.error && !snapshot ? <p className="type-small text-[var(--text-secondary)]">{t("assistant.developer.promptDebug.noInputRecord")}</p> : null}
          {sections.map(section => <InputSection
            key={section.key}
            title={section.title}
            value={section.value}
            open={expandedKey === section.key}
            onToggle={() => setExpandedKey(current => current === section.key ? null : section.key)}
          />)}
        </div>
      </ScrollArea>
    </DrawerContent>
  </Drawer>;
}

function InputSection({ title, value, open, onToggle }: { title: string; value: unknown; open: boolean; onToggle: () => void }) {
  return <section className="overflow-hidden rounded-[var(--radius-control)] border border-[var(--border-1)] bg-[var(--background-fronted)]">
    <button
      type="button"
      aria-expanded={open}
      onClick={onToggle}
      className="flex w-full cursor-pointer items-center gap-2 px-4 py-3 text-left type-small-strong select-none"
    >
      <span aria-hidden className={`inline-block text-[var(--text-tertiary)] transition-transform ${open ? "rotate-90" : ""}`}>▸</span>
      {title}
    </button>
    {open ? <SectionBody value={value} /> : null}
  </section>;
}

function SectionBody({ value }: { value: unknown }) {
  const text = typeof value === "string" ? value : JSON.stringify(value, null, 2) ?? "";
  return <pre className="max-h-[60vh] overflow-auto border-t border-[var(--border-1)] bg-[var(--background-panel)] p-4 whitespace-pre-wrap break-words font-mono type-meta">{text}</pre>;
}

export function ModelInputAction({ threadId, runId }: { threadId: string; runId: string }) {
  const { t } = useDokodI18n();
  const service = useService(IAssistantPromptDebug);
  return (
    <QuickTooltip label={t("assistant.developer.promptDebug.inspectAction")}>
      <button
        type="button"
        aria-label={t("assistant.developer.promptDebug.inspectAction")}
        className="chat-message-button"
        onClick={() => void service.openInput(threadId, runId)}
      >
        <InspectIcon size={14} aria-hidden />
      </button>
    </QuickTooltip>
  );
}
