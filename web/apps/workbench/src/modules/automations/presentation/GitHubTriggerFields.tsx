import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { useComposedInputValue } from "@dokod/ui-react-hooks";
import { Button } from "@dokod/ui-system/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@dokod/ui-system/components/dropdown-menu";
import { Input } from "@dokod/ui-system/components/input";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@dokod/ui-system/components/popover";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@dokod/ui-system/components/select";
import { Switch } from "@dokod/ui-system/components/switch";
import {
  CloseIcon,
  FiltersLinedIcon,
  GitHubBrandIcon,
  WarningLinedIcon,
} from "@dokod/ui-system/icons/system-icons";
import { isImeKeyboardEvent } from "@dokod/ui-system/utils";
import type { Snapshot } from "valtio";
import type {
  AutomationGitHubFilters,
  AutomationGitHubTrigger,
} from "@dokod/sdk";
import { useDokodI18n } from "../../../i18n";
import { ErrorStateAction, WorkbenchError } from "../../../shared/WorkbenchError";
import { QuickTooltip } from "../../../shared/QuickTooltip";
import {
  formatGitHubFilterEditorValue,
  formatGitHubFilterValue,
  getGitHubTriggerRepositoryIssue,
  githubEventName,
  githubFilterLabel,
  githubFilterPlaceholder,
  isGitHubBooleanField,
} from "../domain/github";
import { useAutomations } from "./shared";

export function GitHubTriggerFields({
  triggerKey,
  trigger,
  remove,
  onOpenRepositoryManager,
}: {
  triggerKey: string;
  trigger: Snapshot<AutomationGitHubTrigger>;
  remove: ReactNode;
  onOpenRepositoryManager: () => void;
}) {
  const { t } = useDokodI18n();
  const { state, service } = useAutomations();
  const id = useId();
  const github = state.github;
  const disabled = state.saving || github.loading;
  const active = github.repositories.filter((repo) => repo.status === "active");
  const repository = github.repositories.find(
    (repo) => repo.id === trigger.repositoryConnectionId,
  );
  const repositoryIssue = getGitHubTriggerRepositoryIssue(
    trigger.repositoryConnectionId,
    github.repositories,
  );
  const unavailableRepositoryName = repository?.name || trigger.repository;
  const event = github.catalog.find((entry) => entry.event === trigger.event);

  return (
    <div className="automation-trigger" data-grouped={!!remove || undefined}>
      <div className="flex min-w-0 items-start gap-2">
        <div className="automation-github-trigger-grid">
          <div className="grid min-w-0 gap-1.5">
            <label
              htmlFor={`${id}-repository`}
              className="type-meta text-[var(--text-secondary)]"
            >
              {t("automations.github.repositoryLabel")}
            </label>
            <Select
              value={trigger.repositoryConnectionId}
              disabled={disabled || !active.length}
              onValueChange={(repositoryConnectionId) =>
                service.changeGitHubTrigger(triggerKey, {
                  repositoryConnectionId,
                })
              }
            >
              <SelectTrigger id={`${id}-repository`} className="w-full min-w-0">
                <span className="inline-flex shrink-0 items-center text-[var(--text-secondary)]">
                  <GitHubBrandIcon aria-hidden className="size-3.5" />
                </span>
                <SelectValue
                  placeholder={t(
                    "automations.github.selectRepositoryPlaceholder",
                  )}
                />
              </SelectTrigger>
              <SelectContent>
                {repositoryIssue ? (
                  <SelectItem value={trigger.repositoryConnectionId} disabled>
                    {repositoryIssue === "inactive" && repository
                      ? t("automations.github.repositoryReconnectRequired", {
                          name: repository.name,
                        })
                      : unavailableRepositoryName
                        ? t("automations.github.repositoryDisconnectedOption", {
                            name: unavailableRepositoryName,
                          })
                        : t("automations.github.repositoryUnavailableOption")}
                  </SelectItem>
                ) : null}
                {active.map((repo) => (
                  <SelectItem key={repo.id} value={repo.id}>
                    {repo.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="grid min-w-0 gap-1.5">
            <label
              htmlFor={`${id}-event`}
              className="type-meta text-[var(--text-secondary)]"
            >
              {t("automations.github.eventLabel")}
            </label>
            <Select
              value={trigger.event}
              disabled={disabled}
              onValueChange={(value) => {
                const selected = github.catalog.find(
                  (entry) => entry.event === value,
                );
                if (selected) {
                  service.changeGitHubTrigger(triggerKey, {
                    event: selected.event,
                  });
                }
              }}
            >
              <SelectTrigger id={`${id}-event`} className="w-full min-w-0">
                <SelectValue>{githubEventName(trigger.event)}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                {!event ? (
                  <SelectItem disabled value={trigger.event}>
                    {githubEventName(trigger.event)}
                  </SelectItem>
                ) : null}
                {github.catalog.map(({ event: eventName }) => (
                  <SelectItem key={eventName} value={eventName}>
                    {githubEventName(eventName)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>
        {remove ? <div className="mt-6 shrink-0">{remove}</div> : null}
      </div>
      {repositoryIssue === "inactive" ? (
        <WorkbenchError message={t("automations.github.repositoryInactiveAlert")}>
          <ErrorStateAction disabled={disabled} onClick={onOpenRepositoryManager}>
            {t("automations.github.manageRepositories")}
          </ErrorStateAction>
        </WorkbenchError>
      ) : repositoryIssue ? (
        <div role="alert" className="automation-github-inline-alert automation-github-inline-alert--warn">
          <div className="automation-github-inline-alert-lead">
            <WarningLinedIcon size={14} aria-hidden className="mt-0.5 shrink-0" />
            <span className="min-w-0 flex-1">{t("automations.github.repositoryDisconnectedAlert")}</span>
          </div>
          <div className="automation-github-inline-alert-actions">
            <Button
              type="button"
              size="xs"
              variant="outline"
              disabled={disabled}
              onClick={onOpenRepositoryManager}
            >
              {t("automations.github.manageRepositories")}
            </Button>
          </div>
        </div>
      ) : null}
      <GitHubTriggerFilters
        key={trigger.event}
        triggerKey={triggerKey}
        trigger={trigger}
        fields={event?.fields ?? []}
        disabled={disabled}
      />
    </div>
  );
}

function GitHubFilterValueChip({
  field,
  label,
  value,
  placeholder,
  disabled,
  open,
  onOpenChange,
  onCommit,
  onRemove,
}: {
  field: keyof AutomationGitHubFilters;
  label: string;
  value: string | readonly string[] | boolean | undefined;
  placeholder: string;
  disabled: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCommit: (next: string) => void;
  onRemove: () => void;
}) {
  const { t } = useDokodI18n();
  const fieldId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const displayValue = formatGitHubFilterValue(value);
  const editorValue = formatGitHubFilterEditorValue(value);
  const isEmpty = displayValue.length === 0;
  const [localText, setLocalText] = useState(editorValue);

  useEffect(() => {
    if (!open) {
      setLocalText(editorValue);
    }
  }, [editorValue, open]);

  const input = useComposedInputValue({
    value: localText,
    onCommit: (next) => {
      setLocalText(next);
      onCommit(next);
    },
  });

  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <div
        className="automation-github-filter-chip"
        data-filter-field={field}
        data-empty={isEmpty || undefined}
      >
        <PopoverTrigger asChild>
          <button
            type="button"
            disabled={disabled}
            aria-label={t("automations.github.editFilterAria", { label })}
            className="automation-github-filter-chip-trigger"
          >
            <span className="automation-github-filter-chip-key">{label}</span>
            <span className="automation-github-filter-chip-value">
              {isEmpty ? t("automations.schedule.notSet") : displayValue}
            </span>
          </button>
        </PopoverTrigger>
        <QuickTooltip label={t("automations.github.removeFilterAria", { label })}>
          <button
            type="button"
            disabled={disabled}
            aria-label={t("automations.github.removeFilterAria", { label })}
            className="automation-github-filter-chip-remove"
            onClick={onRemove}
          >
            <CloseIcon size={12} className="size-3" aria-hidden />
          </button>
        </QuickTooltip>
      </div>
      <PopoverContent
        align="start"
        sideOffset={6}
        mobilePresentation="anchored"
        className="w-72 max-w-[calc(100vw-32px)] p-3"
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          inputRef.current?.focus();
        }}
      >
        <div className="grid min-w-0 gap-2">
          <label
            htmlFor={fieldId}
            className="type-meta-strong text-[var(--text-primary)]"
          >
            {label}
          </label>
          <Input
            ref={inputRef}
            id={fieldId}
            disabled={disabled}
            value={input.value}
            placeholder={placeholder}
            onChange={input.onChange}
            onCompositionStart={input.onCompositionStart}
            onCompositionEnd={input.onCompositionEnd}
            onBlur={input.onBlur}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !isImeKeyboardEvent(event)) {
                event.preventDefault();
                onOpenChange(false);
              }
            }}
          />
        </div>
      </PopoverContent>
    </Popover>
  );
}

function GitHubTriggerFilters({
  triggerKey,
  trigger,
  fields,
  disabled,
}: {
  triggerKey: string;
  trigger: Snapshot<AutomationGitHubTrigger>;
  fields: readonly (keyof AutomationGitHubFilters)[];
  disabled: boolean;
}) {
  const { t } = useDokodI18n();
  const { service } = useAutomations();
  const id = useId();
  const [editingField, setEditingField] = useState<
    keyof AutomationGitHubFilters | null
  >(null);
  const pendingEditFieldRef = useRef<keyof AutomationGitHubFilters | null>(
    null,
  );

  const configured = fields.filter((field) => field in trigger);
  const available = fields.filter((field) => !(field in trigger));

  useEffect(() => {
    if (available.length > 0 || !pendingEditFieldRef.current) return;
    const pending = pendingEditFieldRef.current;
    pendingEditFieldRef.current = null;
    setEditingField(pending);
  }, [available.length]);

  if (!fields.length) return null;

  return (
    <div
      data-github-trigger-filters
      className="automation-github-filter-section"
    >
      <div className="automation-github-filter-bar">
        {configured.length > 1 ? (
          <span className="type-meta text-[var(--text-tertiary)]">
            {t("automations.github.matchAllFilters")}
          </span>
        ) : null}
        {configured.map((field) => {
          const value = trigger[field];
          const label = githubFilterLabel(field);
          const fieldId = `${id}-${field}`;

          if (isGitHubBooleanField(field)) {
            return (
              <div
                key={field}
                className="automation-github-filter-chip"
                data-filter-field={field}
              >
                <label
                  htmlFor={fieldId}
                  className={`automation-github-filter-chip-key${
                    disabled ? " cursor-not-allowed" : " cursor-pointer"
                  }`}
                >
                  {label}
                </label>
                <Switch
                  id={fieldId}
                  size="compact"
                  disabled={disabled}
                  checked={value === true}
                  onCheckedChange={(checked) =>
                    service.changeGitHubFilter(triggerKey, field, checked)
                  }
                />
                <QuickTooltip
                  label={t("automations.github.removeFilterAria", { label })}
                >
                  <button
                    type="button"
                    disabled={disabled}
                    aria-label={t("automations.github.removeFilterAria", {
                      label,
                    })}
                    className="automation-github-filter-chip-remove"
                    onClick={() =>
                      service.changeGitHubFilter(triggerKey, field, undefined)
                    }
                  >
                    <CloseIcon size={12} className="size-3" aria-hidden />
                  </button>
                </QuickTooltip>
              </div>
            );
          }

          return (
            <GitHubFilterValueChip
              key={field}
              field={field}
              label={label}
              value={value}
              placeholder={githubFilterPlaceholder(field)}
              disabled={disabled}
              open={editingField === field}
              onOpenChange={(nextOpen) =>
                setEditingField(nextOpen ? field : null)
              }
              onCommit={(next) =>
                service.changeGitHubFilter(triggerKey, field, next)
              }
              onRemove={() => {
                if (editingField === field) setEditingField(null);
                service.changeGitHubFilter(triggerKey, field, undefined);
              }}
            />
          );
        })}
        {available.length ? (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="xs"
                disabled={disabled}
                className="gap-1.5 text-[var(--text-secondary)]"
              >
                <FiltersLinedIcon aria-hidden className="size-3.5" />
                {t("automations.github.addFilter")}
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="start"
              mobilePresentation="anchored"
              onCloseAutoFocus={(event) => {
                const pending = pendingEditFieldRef.current;
                if (!pending) return;
                pendingEditFieldRef.current = null;
                event.preventDefault();
                setEditingField(pending);
              }}
            >
              {available.map((field) => (
                <DropdownMenuItem
                  key={field}
                  onSelect={() => {
                    const isBool = isGitHubBooleanField(field);
                    service.changeGitHubFilter(
                      triggerKey,
                      field,
                      isBool ? true : "",
                    );
                    if (!isBool) {
                      pendingEditFieldRef.current = field;
                    }
                  }}
                >
                  {githubFilterLabel(field)}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
      </div>
    </div>
  );
}
