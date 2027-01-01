import "./assistantSettingsSurface.css";
import { useLayoutEffect, useRef, useState } from "react";
import { useService } from "@dokod/infra/di";
import { useSnapshot } from "valtio";
import { SettingsIcon } from "@dokod/ui-system/icons/system-icons";
import { ComposerSetupHint } from "../../../shared/chat/ComposerSetupHint";
import { evaluateRouterSlotAvailability } from "../domain/routerSlotAvailability";
import { setupUnchecked } from "../domain/setup";
import { useRouterTargetSnapshot } from "./usePrimaryRouterSendBlock";
import { IAgentWorkbench } from "../../agent/contract";
import { IAssistantDocuments, IAssistantService } from "../contract";
import type { MemoryEditJob } from "@dokod/sdk";
import { Button } from "@dokod/ui-system/components/button";
import { Spinner } from "@dokod/ui-system/components/spinner";
import { Textarea } from "@dokod/ui-system/components/textarea";
import { isImeKeyboardEvent } from "@dokod/ui-system/utils";
import { useDokodI18n } from "../../../i18n";
import { QuickTooltip } from "../../../shared/QuickTooltip";

const MEMORY_COMPOSER_MAX_HEIGHT_PX = 240;

function useMemoryEditNeedsSetup() {
  const { agent } = useSnapshot(useService(IAssistantService).store);
  const main = agent?.routers.find(item => item.routerConversationId === agent.mainRouterConversationId);
  const snapshot = useRouterTargetSnapshot(main ?? null);
  if (!main || (main.setupState !== "ready" && main.setupState !== setupUnchecked)) return true;
  const managed = snapshot.agentsByComputer[main.computerId]?.[main.agentKey];
  if (managed && managed.management.state !== "installed") return true;
  return evaluateRouterSlotAvailability({
    target: main,
    directoryReady: snapshot.directoryReady,
    computer: snapshot.computers.find(item => item.computerId === main.computerId) ?? null,
    agent: managed ? {
      availability: managed.availability,
      accountStatus: snapshot.primaryAccountStatus ?? managed.management.account,
      sourceSummary: managed.sourceSummary,
      sources: snapshot.primarySources,
    } : null,
  }) !== "available";
}

export interface MemoryEditPreset {
  readonly id: string;
  readonly label: string;
  readonly prompt: string;
}

export interface MemoryEditComposerProps {
  readonly scopeKey: string;
  readonly placeholder: string;
  readonly activeEdit?: { readonly status: MemoryEditJob["status"] } | null;
  readonly error?: string;
  readonly errorCode?: string;
  readonly notice?: string;
  readonly canUndo?: boolean;
  readonly undoing?: boolean;
  readonly lastSubmitted?: string;
  readonly presets?: readonly MemoryEditPreset[];
  readonly onSubmit: (instruction: string) => Promise<boolean> | boolean;
  readonly onUndo?: () => Promise<void> | void;
  readonly onConfigureAssistant?: () => void;
  readonly borderless?: boolean;
  readonly testId?: string;
}

/**
 * Bottom natural-language input bar for updating a memory scope via the
 * owner's default Agent sandbox (`memory_edit` hidden session), with async
 * submitting state, quick preset chips, error retry, and one-click Undo.
 */
export function MemoryEditComposer({
  scopeKey,
  placeholder,
  activeEdit,
  error,
  errorCode,
  notice,
  canUndo = false,
  undoing = false,
  lastSubmitted: persistedLastSubmitted,
  presets,
  onSubmit,
  onUndo,
  onConfigureAssistant,
  borderless = false,
  testId,
}: MemoryEditComposerProps) {
  const { t } = useDokodI18n();
  const documents = useService(IAssistantDocuments);
  const text = useSnapshot(documents.store, { sync: true }).editDrafts[scopeKey] ?? "";
  const setText = (value: string) => documents.changeEditDraft(scopeKey, value);
  const workbench = useService(IAgentWorkbench);
  const needsSetup = useMemoryEditNeedsSetup();
  const setup = needsSetup ? {
    label: t("common.chat.composer.configureAgent"),
    open: onConfigureAssistant ?? (() => workbench.navigate("computers")),
  } : undefined;
  const [localLastSubmitted, setLocalLastSubmitted] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);

  const lastSubmitted = persistedLastSubmitted || localLastSubmitted;
  const isRunning = submitting || activeEdit?.status === "running";
  const sendDisabled = isRunning || (!setup && text.trim().length === 0);
  const sendLabel = isRunning
    ? t("assistant.documents.edit.updating")
    : setup?.label ?? t("assistant.documents.edit.send");

  useLayoutEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = "auto";
    if (el.scrollHeight > 0) {
      el.style.height = `${Math.min(el.scrollHeight, MEMORY_COMPOSER_MAX_HEIGHT_PX)}px`;
    }
  }, [text]);

  const handleSend = async () => {
    const value = text.trim();
    if (isRunning) return;
    if (setup) return setup.open();
    if (!value) return;
    setLocalLastSubmitted(value);
    setSubmitting(true);
    try {
      const ok = await onSubmit(value);
      if (ok) {
        setText("");
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className={
        borderless
          ? "flex flex-col gap-2.5"
          : "flex flex-col gap-2.5 border-t border-[var(--border-1)] pt-3"
      }
      data-testid={testId}
    >
      {isRunning ? (
        <div
          className="flex items-center gap-2 rounded-lg border border-[var(--border-1)] bg-[var(--surface-well)] px-3 py-2 text-xs text-[var(--text-secondary)]"
          data-testid="memory-edit-running-banner"
        >
          <Spinner size={14} />
          <span>{t("assistant.documents.edit.updating")}</span>
        </div>
      ) : null}

      {!isRunning && error ? (
        <div
          className="flex items-center justify-between gap-2 rounded-lg border border-[color-mix(in_srgb,var(--state-danger)_30%,transparent)] bg-[color-mix(in_srgb,var(--state-danger)_8%,transparent)] px-3 py-2 text-xs text-[var(--state-danger)]"
          data-testid="memory-edit-error-banner"
        >
          <span className="min-w-0 flex-1 break-words">{error}</span>
          {errorCode === "host_not_ready" && onConfigureAssistant ? (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={onConfigureAssistant}
              data-testid="memory-edit-configure-button"
            >
              {t("assistant.documents.edit.configure")}
            </Button>
          ) : lastSubmitted ? (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => {
                setText(lastSubmitted);
                inputRef.current?.focus();
              }}
            >
              {t("assistant.documents.edit.retry")}
            </Button>
          ) : null}
        </div>
      ) : null}

      {!isRunning && !error && (notice || canUndo) ? (
        <div
          className="flex items-center justify-between gap-2 rounded-lg border border-[var(--border-1)] bg-[var(--surface-well)] px-3 py-1.5 text-xs text-[var(--text-secondary)]"
          data-testid="memory-edit-undo-banner"
        >
          <span>{notice || t("assistant.documents.edit.updated")}</span>
          {canUndo && onUndo ? (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={undoing}
              onClick={() => void onUndo()}
              data-testid="memory-edit-undo-button"
            >
              {undoing ? t("assistant.documents.edit.undoing") : t("assistant.documents.edit.undo")}
            </Button>
          ) : null}
        </div>
      ) : null}

      {presets && presets.length > 0 ? (
        <div className="flex flex-wrap gap-1.5" data-testid="memory-edit-presets">
          {presets.map((preset) => (
            <Button
              key={preset.id}
              type="button"
              size="sm"
              variant="secondary"
              disabled={isRunning}
              onClick={() => {
                setText(preset.prompt);
                inputRef.current?.focus();
              }}
              data-testid={`memory-edit-preset-${preset.id}`}
            >
              {preset.label}
            </Button>
          ))}
        </div>
      ) : null}

      {!isRunning && setup && <ComposerSetupHint action={setup} />}
      <div
        className="dokod-memory-composer-shell"
        data-disabled={isRunning ? "true" : undefined}
        onClick={(e) => {
          if (isRunning) return;
          if (e.target instanceof HTMLElement && e.target.closest("button")) return;
          inputRef.current?.focus();
        }}
      >
        <Textarea
          ref={inputRef}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (isImeKeyboardEvent(e.nativeEvent)) return;
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              void handleSend();
            }
          }}
          placeholder={placeholder}
          disabled={isRunning}
          rows={1}
          className="dokod-memory-composer-input"
          data-testid="memory-edit-input"
        />
        <div className="dokod-memory-composer-footer">
          <QuickTooltip label={isRunning || setup ? sendLabel : undefined} side="top">
            <button
              type="button"
              className="dokod-memory-composer-send"
              disabled={sendDisabled}
              aria-busy={isRunning || undefined}
              aria-label={sendLabel}
              onClick={() => void handleSend()}
              data-testid="memory-edit-submit"
            >
              <span
                key={isRunning ? "submitting" : "send"}
                className="dokod-memory-composer-send-glyph"
              >
                {isRunning ? (
                  <Spinner size={16} />
                ) : setup ? (
                  <SettingsIcon aria-hidden size={17} />
                ) : (
                  <svg
                    width="20"
                    height="20"
                    viewBox="0 0 24 24"
                    fill="none"
                    aria-hidden="true"
                  >
                    <path
                      d="M2.74311 8.80587C2.84592 8.40096 3.14571 8.08844 3.54551 7.97033L18.5197 3.51569C18.9336 3.39383 19.3809 3.5054 19.6881 3.81262C19.9951 4.11984 20.1076 4.56798 19.9857 4.9817L15.5311 19.9559C15.413 20.3557 15.1005 20.6555 14.6956 20.7583C14.2895 20.8597 13.869 20.7438 13.5721 20.4469L10.455 15.1823C10.8585 14.6483 12.1563 12.9094 14.3475 9.96528C14.6086 9.70419 14.6382 9.31168 14.4138 9.08692C14.1891 8.86221 13.796 8.8913 13.5348 9.15252L8.31088 13.0423L3.05316 9.92799C2.7562 9.63104 2.64049 9.21071 2.74311 8.80587Z"
                      fill="currentColor"
                    />
                  </svg>
                )}
              </span>
            </button>
          </QuickTooltip>
        </div>
      </div>
    </div>
  );
}
