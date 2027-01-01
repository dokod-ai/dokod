import { Button } from "@dokod/ui-system/components/button";
import { Spinner } from "@dokod/ui-system/components/spinner";
import { StatusDot } from "@dokod/ui-system/components/status-dot";
import { useDokodI18n, type DokodTranslateFn } from "../../../i18n";
import { cloudComputerAccessStore } from "../../../shared/cloudComputerAccess";
import { preloadNewComputerDialog } from "../../computers/presentation";
import type { ChannelReadinessState } from "../domain/channelReadiness";

export interface ChannelReadinessActions {
  readonly state: ChannelReadinessState;
  readonly creatingComputer?: boolean;
  onCreateComputer(): void;
  onOpenComputers(): void;
}

export function channelReadinessActionLabel(
  state: Exclude<ChannelReadinessState, "ready">,
  t: DokodTranslateFn,
): string {
  if (state === "no_computer") {
    return t(cloudComputerAccessStore.canCreate ? "assistant.settings.channels.readiness.noComputerAction" : "common.chat.recovery.local");
  }
  if (state === "setup_required") {
    return t("agent.navigation.openPage", { page: t("agent.navigation.labels.unifiedAgentComputers") });
  }
  return t("assistant.settings.channels.readiness.noModelSourceAction");
}

function copyForState(
  state: Exclude<ChannelReadinessState, "ready">,
  t: DokodTranslateFn,
): { title: string; description: string; dialogDescription: string } {
  if (state === "no_computer") {
    return {
      title: t("assistant.settings.channels.readiness.noComputerTitle"),
      description: t("assistant.settings.channels.readiness.noComputerDescription"),
      dialogDescription: t(
        "assistant.settings.channels.readiness.noComputerDialogDescription",
      ),
    };
  }
  if (state === "setup_required") {
    const page = t("agent.navigation.labels.unifiedAgentComputers");
    return {
      title: t("assistant.settings.channels.readiness.setupRequiredTitle"),
      description: t(
        "assistant.settings.channels.readiness.setupRequiredDescription",
        { page },
      ),
      dialogDescription: t(
        "assistant.settings.channels.readiness.setupRequiredDialogDescription",
        { page },
      ),
    };
  }
  return {
    title: t("assistant.settings.channels.readiness.noModelSourceTitle"),
    description: t(
      "assistant.settings.channels.readiness.noModelSourceDescription",
    ),
    dialogDescription: t(
      "assistant.settings.channels.readiness.noModelSourceDialogDescription",
    ),
  };
}

/**
 * Non-blocking readiness banner shown above the IM channels list whenever the
 * account still needs a cloud computer, installed Agent, or usable Model source.
 */
export function ChannelReadinessBanner({
  state,
  creatingComputer = false,
  onCreateComputer,
  onOpenComputers,
}: ChannelReadinessActions) {
  const { t } = useDokodI18n();
  if (creatingComputer) {
    return (
      <div
        role="status"
        className="flex items-center gap-2.5 rounded-[var(--radius-control)] border border-[var(--border-1)] bg-[var(--background-soft)] px-4 py-3 type-small text-[var(--surface-ink-2)]"
      >
        <Spinner size={14} className="shrink-0" />
        <span>{t("assistant.setup.creatingComputer")}</span>
      </div>
    );
  }
  if (state === "ready") return null;

  const copy = copyForState(state, t);
  const actionLabel = channelReadinessActionLabel(state, t);
  const isCreate = state === "no_computer";

  return (
    <div
      role="status"
      className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-control)] border border-[color-mix(in_srgb,var(--status-warning-strong)_24%,var(--border-1))] bg-[color-mix(in_srgb,var(--status-warning-strong)_8%,var(--card))] px-4 py-3"
    >
      <div className="flex min-w-0 flex-1 items-start gap-2.5">
        <StatusDot tone="amber" size="xs" className="mt-1.5 shrink-0" />
        <div className="flex min-w-0 flex-col gap-0.5">
          <span className="text-[13px] font-semibold leading-5 text-[var(--surface-ink)]">
            {copy.title}
          </span>
          <span className="text-[12px] leading-4 text-[var(--surface-ink-2)]">
            {copy.description}
          </span>
        </div>
      </div>
      <Button
        type="button"
        variant={isCreate ? "default" : "outline"}
        size="sm"
        className="shrink-0"
        onMouseEnter={() => {
          if (isCreate) void preloadNewComputerDialog();
        }}
        onFocus={() => {
          if (isCreate) void preloadNewComputerDialog();
        }}
        onClick={isCreate ? onCreateComputer : onOpenComputers}
      >
        {actionLabel}
      </Button>
    </div>
  );
}

/**
 * Compact next-step card rendered inside a channel binding dialog once pairing
 * succeeds while the account still cannot answer IM messages yet.
 */
export function ChannelDialogReadinessCard({
  state,
}: {
  state: ChannelReadinessState;
}) {
  const { t } = useDokodI18n();
  if (state === "ready") return null;

  const copy = copyForState(state, t);
  return (
    <div
      role="status"
      className="flex flex-col gap-1 rounded-[var(--radius-control)] border border-[color-mix(in_srgb,var(--status-warning-strong)_24%,var(--border-1))] bg-[color-mix(in_srgb,var(--status-warning-strong)_8%,var(--card))] px-3.5 py-3"
    >
      <div className="flex items-center gap-2 text-[13px] font-semibold leading-5 text-[var(--surface-ink)]">
        <StatusDot tone="amber" size="xs" className="shrink-0" />
        <span>{t("assistant.settings.channels.readiness.dialogHeading")}</span>
      </div>
      <p className="m-0 text-[12px] leading-relaxed text-[var(--surface-ink-2)]">
        {copy.dialogDescription}
      </p>
    </div>
  );
}
