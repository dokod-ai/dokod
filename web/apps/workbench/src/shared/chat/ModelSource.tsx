import "../../modules/agent-management/presentation/agentModelSources.css";
import { useState, type ReactNode, type FormEventHandler, type RefObject } from "react";
import { Button } from "@dokod/ui-system/components/button";
import { Input } from "@dokod/ui-system/components/input";
import { SegmentBar } from "@dokod/ui-system/components/segment-bar";
import { preventImeSubmit } from "@dokod/ui-system/utils";
import { OverflowTooltip } from "@dokod/ui-system/components/tooltip";
import { useDokodI18n } from "../../i18n";
import { WorkbenchError } from "../WorkbenchError";
import { KeyLinedIcon } from "@dokod/ui-system/icons/linear-icons";
import { MAX_MODEL_SOURCE_NAME_BYTES } from "./modelSourceValidation";

export interface ModelSourceDraft {
  name: string;
  baseUrl: string;
  apiKey: string;
  protocol: string;
  wireApi: string;
}

export interface ModelSourceFieldErrors {
  readonly name?: string;
  readonly baseUrl?: string;
  readonly apiKey?: string;
}

export function ModelSourceEditor({
  id,
  editing,
  canKeepApiKey,
  dirty = true,
  pending,
  deleteDisabled = false,
  draft,
  fieldErrors,
  submitError,
  nameBytes,
  nameInputRef,
  baseUrlInputRef,
  apiKeyInputRef,
  allowedProtocols,
  allowedOpenaiWireApis,
  onChange,
  onSubmit,
  onCancel,
  onDelete,
  title,
  beforeFields,
  autoFocus = true,
}: {
  id: string;
  editing: boolean;
  canKeepApiKey: boolean;
  dirty?: boolean;
  pending: boolean;
  deleteDisabled?: boolean;
  draft: ModelSourceDraft;
  fieldErrors?: ModelSourceFieldErrors;
  submitError?: string;
  nameBytes?: number;
  nameInputRef?: RefObject<HTMLInputElement | null>;
  baseUrlInputRef?: RefObject<HTMLInputElement | null>;
  apiKeyInputRef?: RefObject<HTMLInputElement | null>;
  allowedProtocols?: readonly ("anthropic" | "openai")[];
  allowedOpenaiWireApis?: readonly ("responses" | "chat-completions")[];
  onChange: (patch: Partial<ModelSourceDraft>) => void;
  onSubmit: FormEventHandler<HTMLFormElement>;
  onCancel: () => void;
  onDelete?: () => void;
  title?: string;
  beforeFields?: ReactNode;
  autoFocus?: boolean;
}) {
  const { t } = useDokodI18n();
  const [showAdvanced, setShowAdvanced] = useState(
    editing && (draft.protocol !== "openai" || draft.wireApi === "chat-completions"),
  );
  const canSave = !pending && dirty;
  const showNameCounter =
    typeof nameBytes === "number" &&
    (nameBytes > 200 || Boolean(fieldErrors?.name));

  return (
    <form
      id={id}
      noValidate
      onKeyDown={preventImeSubmit}
      onSubmit={(event) => {
        if (!canSave) {
          event.preventDefault();
          return;
        }
        onSubmit(event);
      }}
      className="dokod-source-form"
    >
      <div className="dokod-source-form__scroll">
        {title ? (
          <div className="dokod-source-form__head">
            <h3 className="dokod-source-form__title">{title}</h3>
          </div>
        ) : null}
        {beforeFields}
        <div className="dokod-source-form__grid">
          <div className="dokod-source-form__field">
            <div className="dokod-source-form__label-row">
              <label htmlFor={`${id}-name`} className="dokod-source-form__label">
                {t("common.chat.modelSource.nameLabel")}
              </label>
              {showNameCounter ? (
                <span
                  className={
                    nameBytes > MAX_MODEL_SOURCE_NAME_BYTES
                      ? "dokod-source-form__counter dokod-source-form__counter--over tabular-nums"
                      : "dokod-source-form__counter tabular-nums"
                  }
                >
                  {nameBytes} / {MAX_MODEL_SOURCE_NAME_BYTES}
                </span>
              ) : null}
            </div>
            <Input
              ref={nameInputRef}
              id={`${id}-name`}
              required
              autoFocus={autoFocus}
              disabled={pending}
              aria-invalid={fieldErrors?.name ? true : undefined}
              aria-describedby={fieldErrors?.name ? `${id}-name-error` : undefined}
              value={draft.name}
              placeholder="OpenAI / Anthropic"
              className="text-[13px]"
              onChange={(e) => onChange({ name: e.target.value })}
            />
            {fieldErrors?.name ? (
              <p
                id={`${id}-name-error`}
                role="alert"
                className="dokod-source-form__field-error"
              >
                {fieldErrors.name}
              </p>
            ) : null}
          </div>

          <div className="dokod-source-form__field">
            <label htmlFor={`${id}-base-url`} className="dokod-source-form__label">
              {t("common.chat.modelSource.baseUrlLabel")}
            </label>
            <Input
              ref={baseUrlInputRef}
              id={`${id}-base-url`}
              type="url"
              required
              disabled={pending}
              aria-invalid={fieldErrors?.baseUrl ? true : undefined}
              aria-describedby={fieldErrors?.baseUrl ? `${id}-base-url-error` : undefined}
              value={draft.baseUrl}
              placeholder={
                draft.protocol === "anthropic"
                  ? "https://api.anthropic.com"
                  : "https://api.openai.com/v1"
              }
              className="font-mono text-[12.5px]"
              onChange={(e) => onChange({ baseUrl: e.target.value })}
            />
            {fieldErrors?.baseUrl ? (
              <p
                id={`${id}-base-url-error`}
                role="alert"
                className="dokod-source-form__field-error"
              >
                {fieldErrors.baseUrl}
              </p>
            ) : null}
          </div>

          <div className="dokod-source-form__field">
            <label htmlFor={`${id}-api-key`} className="dokod-source-form__label">
              {t("common.chat.modelSource.apiKeyLabel")}
            </label>
            <Input
              ref={apiKeyInputRef}
              id={`${id}-api-key`}
              type="password"
              autoComplete="off"
              required={!canKeepApiKey}
              disabled={pending}
              aria-invalid={fieldErrors?.apiKey ? true : undefined}
              aria-describedby={fieldErrors?.apiKey ? `${id}-api-key-error` : undefined}
              value={draft.apiKey}
              placeholder={
                canKeepApiKey
                  ? t("common.chat.modelSource.apiKeyKeepPlaceholder")
                  : "sk-..."
              }
              className="font-mono text-[12.5px]"
              onChange={(e) => onChange({ apiKey: e.target.value })}
            />
            {fieldErrors?.apiKey ? (
              <p
                id={`${id}-api-key-error`}
                role="alert"
                className="dokod-source-form__field-error"
              >
                {fieldErrors.apiKey}
              </p>
            ) : null}
          </div>

          <div>
            <Button
              type="button"
              variant="ghost"
              size="xs"
              aria-expanded={showAdvanced}
              onClick={() => setShowAdvanced(open => !open)}
            >
              {showAdvanced ? t("common.actions.hideAdvanced") : t("common.actions.showAdvanced")}
            </Button>
          </div>
          {showAdvanced ? (
            <>
              <div className="dokod-source-form__field">
                <span className="dokod-source-form__label">
                  {t("common.chat.modelSource.protocolLabel")}
                </span>
                <SegmentBar
                  role="radiogroup"
                  width="equal"
                  size="compact"
                  className="w-full"
                  ariaLabel={t("common.chat.modelSource.protocolLabel")}
                  value={draft.protocol}
                  onValueChange={(protocol) => {
                    if (protocol === "openai" && allowedOpenaiWireApis?.length && !allowedOpenaiWireApis.includes(draft.wireApi as "responses" | "chat-completions")) {
                      onChange({ protocol, wireApi: allowedOpenaiWireApis[0] });
                      return;
                    }
                    onChange({ protocol });
                  }}
                  segments={[
                    {
                      value: "anthropic",
                      label: "Anthropic",
                      disabled: pending || editing || Boolean(allowedProtocols && !allowedProtocols.includes("anthropic")),
                    },
                    {
                      value: "openai",
                      label: "OpenAI",
                      disabled: pending || editing || Boolean(allowedProtocols && !allowedProtocols.includes("openai")),
                    },
                  ]}
                />
              </div>

              {draft.protocol === "openai" ? (
                <div className="dokod-source-form__field">
                  <span className="dokod-source-form__label">
                    {t("common.chat.modelSource.apiFormatLabel")}
                  </span>
                  <SegmentBar
                    role="radiogroup"
                    width="equal"
                    size="compact"
                    className="w-full"
                    ariaLabel={t("common.chat.modelSource.apiFormatLabel")}
                    value={draft.wireApi}
                    onValueChange={(wireApi) => onChange({ wireApi })}
                    segments={[
                      {
                        value: "responses",
                        label: "Responses",
                        disabled: pending || editing || Boolean(allowedOpenaiWireApis && !allowedOpenaiWireApis.includes("responses")),
                      },
                      {
                        value: "chat-completions",
                        label: "Chat Completions",
                        disabled: pending || editing || Boolean(allowedOpenaiWireApis && !allowedOpenaiWireApis.includes("chat-completions")),
                      },
                    ]}
                  />
                </div>
              ) : null}
            </>
          ) : null}
        </div>
      </div>

      {submitError ? (
        <div className="dokod-source-form__submit-error">
          <WorkbenchError layout="compact" message={submitError} />
        </div>
      ) : null}

      <footer className="dokod-source-form__footer" data-dirty={canSave ? "true" : undefined}>
        {editing && onDelete ? (
          <Button
            type="button"
            variant="destructive"
            size="default"
            disabled={deleteDisabled}
            onClick={onDelete}
          >
            {t("common.actions.delete")}
          </Button>
        ) : null}
        <div className="dokod-source-form__footer-actions">
          <Button type="button" variant="ghost" size="default" disabled={pending} onClick={onCancel}>
            {t("common.actions.cancel")}
          </Button>
          <Button type="submit" variant="default" size="default" disabled={!canSave} unsaved={canSave}>
            {t("common.actions.save")}
          </Button>
        </div>
      </footer>
    </form>
  );
}

export const modelSourceActionClassName = "dokod-source-action-btn shrink-0";

type Slot = { children: ReactNode; className?: string };
export function ModelSourceFact(p: Slot & { title?: string }) {
  return (
    <OverflowTooltip
      label={p.title}
      alwaysShow={Boolean(p.title && typeof p.children === "string" && p.title !== p.children)}
    >
      <p className="m-0 truncate type-small font-medium text-[var(--text-primary)]">{p.children}</p>
    </OverflowTooltip>
  );
}

export function ModelSourceMeta(p: Slot) {
  return (
    <div className={p.className ? `type-meta text-[var(--text-tertiary)] ${p.className}` : "type-meta text-[var(--text-tertiary)]"}>
      {p.children}
    </div>
  );
}

export function ModelSourceFlow(p: Slot & { variant: string }) {
  return (
    <section
      data-model-source-flow={p.variant}
      className={p.className}
    >
      {p.children}
    </section>
  );
}

export function ModelSourceKeyGlyph({ size }: { size?: "sm" | "md" }) {
  return <KeyLinedIcon size={size === "sm" ? 14 : 16} />;
}
