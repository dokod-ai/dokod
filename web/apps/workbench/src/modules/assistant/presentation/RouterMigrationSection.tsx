import { Button } from "@dokod/ui-system/components/button";
import { RadioIndicator } from "@dokod/ui-system/components/radio-indicator";
import { OverflowTooltip } from "@dokod/ui-system/components/tooltip";
import { CheckIcon } from "@dokod/ui-system/icons/system-icons";
import { useDokodI18n } from "../../../i18n";
import { ComputerUnavailableHint, useComputerUnavailableText } from "./ComputerUnavailableHint";
import type {
  RouterMigrationAction,
  RouterMigrationCandidate,
  RouterOwnershipCheck,
} from "../contract";

export type { RouterMigrationAction, RouterMigrationCandidate };

export function routerMigrationCandidateKey(
  candidate: Pick<RouterMigrationCandidate, "computerId" | "agentKey">,
): string {
  return `${candidate.computerId}:${candidate.agentKey}`;
}

export function RouterMigrationSection({
  mode,
  ownership,
  onRetryOwnership,
  candidates,
  action,
  selectedKey,
  onActionChange,
  onSelectTarget,
  disabled = false,
  error = "",
}: {
  mode: "delete-computer" | "uninstall-agent";
  ownership: RouterOwnershipCheck;
  onRetryOwnership(): void;
  candidates: readonly RouterMigrationCandidate[];
  action: RouterMigrationAction;
  selectedKey: string;
  onActionChange(action: RouterMigrationAction): void;
  onSelectTarget(key: string): void;
  disabled?: boolean;
  error?: string;
}) {
  const { t } = useDokodI18n();
  const unavailableText = useComputerUnavailableText();

  if (ownership.status === "unaffected") return null;

  if (ownership.status === "loading") {
    return (
      <div
        role="status"
        className="flex items-center gap-2 rounded-[var(--radius-control)] border border-[var(--border-1)] bg-[var(--transparency-block)] px-3 py-2.5 type-meta text-[var(--text-secondary)]"
      >
        <span>{t("assistant.routerMigration.checkingOwnership")}</span>
      </div>
    );
  }

  if (ownership.status === "error") {
    return (
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-control)] border border-[var(--border-1)] bg-[var(--transparency-block)] px-3 py-2.5">
        <span role="alert" className="type-meta text-[var(--state-danger)]">
          {t("assistant.routerMigration.ownershipCheckFailed", {
            reason: ownership.error,
          })}
        </span>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={disabled}
          onClick={onRetryOwnership}
        >
          {t("assistant.conversation.retry")}
        </Button>
      </div>
    );
  }

  const hasCandidates = candidates.length > 0;
  const heading =
    mode === "delete-computer"
      ? t("assistant.routerMigration.deleteComputerHeading")
      : t("assistant.routerMigration.uninstallAgentHeading");
  const migrateLabel =
    mode === "delete-computer"
      ? t("assistant.routerMigration.migrateComputerOption")
      : t("assistant.routerMigration.migrateAgentOption");
  const fallbackLabel = t("assistant.routerMigration.resetOption");
  const emptyNotice = t("assistant.routerMigration.noTargetsResetNotice");
  return (
    <div className="flex min-w-0 flex-col gap-2 rounded-[var(--radius-control)] border border-[var(--border-1)] bg-[var(--transparency-block)] px-3 py-2.5">
      <span className="type-small font-medium text-[var(--text-primary)]">{heading}</span>
      {hasCandidates ? (
        <div className="flex min-w-0 flex-col gap-1.5" role="radiogroup" aria-label={heading}>
          <button
            type="button"
            role="radio"
            aria-checked={action === "migrate"}
            disabled={disabled}
            onClick={() => onActionChange("migrate")}
            className="flex w-full min-w-0 items-center gap-2 rounded-[var(--radius-control)] border border-[var(--border-1)] bg-[var(--bg-surface)] px-2.5 py-2 text-left type-small text-[var(--text-primary)] transition-colors hover:border-[var(--border-2)] disabled:opacity-50"
          >
            <RadioIndicator checked={action === "migrate"} />
            <span className="min-w-0 flex-1">{migrateLabel}</span>
          </button>
          {action === "migrate" ? (
            <div
              className="flex max-h-36 min-w-0 flex-col gap-1 overflow-y-auto pl-5"
              role="radiogroup"
              aria-label={migrateLabel}
            >
              {candidates.map((candidate) => {
                const key = routerMigrationCandidateKey(candidate);
                const unavailable = unavailableText(candidate.unavailable);
                const selected = !unavailable && key === selectedKey;
                return (
                  <ComputerUnavailableHint key={key} text={unavailable}>
                    <button
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      aria-description={unavailable}
                      disabled={disabled || !!unavailable}
                      onClick={() => onSelectTarget(key)}
                      className={
                        selected
                          ? "flex w-full min-w-0 items-center justify-between gap-2 rounded-[var(--radius-control)] border border-[var(--text-primary)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-left type-meta text-[var(--text-primary)]"
                          : "flex w-full min-w-0 items-center justify-between gap-2 rounded-[var(--radius-control)] border border-[var(--border-1)] bg-transparent px-2.5 py-1.5 text-left type-meta text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-50"
                      }
                    >
                      <span className="flex min-w-0 max-w-[55%] shrink-0 items-center gap-1.5">
                        <CheckIcon
                          aria-hidden
                          size={12}
                          className={selected ? "shrink-0 opacity-100" : "shrink-0 opacity-0"}
                        />
                        <span className="truncate font-medium">{candidate.agentLabel}</span>
                      </span>
                      <OverflowTooltip label={candidate.computerLabel}>
                        <span className="min-w-0 flex-1 truncate text-right text-[var(--text-tertiary)]">
                          {candidate.computerLabel}
                        </span>
                      </OverflowTooltip>
                    </button>
                  </ComputerUnavailableHint>
                );
              })}
            </div>
          ) : null}
          <button
            type="button"
            role="radio"
            aria-checked={action === "fallback"}
            disabled={disabled}
            onClick={() => onActionChange("fallback")}
            className="flex w-full min-w-0 items-center gap-2 rounded-[var(--radius-control)] border border-[var(--border-1)] bg-[var(--bg-surface)] px-2.5 py-2 text-left type-small text-[var(--text-primary)] transition-colors hover:border-[var(--border-2)] disabled:opacity-50"
          >
            <RadioIndicator checked={action === "fallback"} />
            <span className="min-w-0 flex-1">{fallbackLabel}</span>
          </button>
        </div>
      ) : (
        <p className="m-0 type-meta text-[var(--text-secondary)]">{emptyNotice}</p>
      )}
      {error ? (
        <p role="alert" className="m-0 type-meta text-[var(--state-danger)]">
          {error}
        </p>
      ) : null}
    </div>
  );
}
