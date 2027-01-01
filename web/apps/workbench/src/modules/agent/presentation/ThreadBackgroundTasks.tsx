import type { BackgroundTask } from "@dokod/sdk";
import { useService } from "@dokod/infra/di";
import { Button } from "@dokod/ui-system/components/button";
import { computerPresence } from "../../computers/domain/computer";
import { usePaneSnapshot } from "../../../shared/useVisibleSnapshot";
import { useDokodI18n } from "../../../i18n";
import { OverflowTooltip } from "@dokod/ui-system/components/tooltip";
import { IComputerDirectory } from "../../computer-directory/contract";
import type { ThreadService } from "../contract";

const kindLabelKeys: Record<string, string> = {
  command: "agent.backgroundTasks.kinds.command",
  monitor: "agent.backgroundTasks.kinds.monitor",
  subagent: "agent.backgroundTasks.kinds.subagent",
  other: "agent.backgroundTasks.kinds.other",
};

const SHELL_WRAPPER_RE =
  /^(?:\/usr\/bin\/env\s+)?(?:(?:\/[\w./-]+)?(?:ba|z|da|k|a)?sh)\s+(?:-[a-zA-Z]*c|--command)\s+([\s\S]+)$/;

type TaskTone = "waiting" | "running" | "paused";

/** The Agent's running background work, each stoppable on its own. */
export function ThreadBackgroundTasks({ service }: { service: ThreadService }) {
  const { t } = useDokodI18n();
  const state = usePaneSnapshot(service.store);
  const { directory } = usePaneSnapshot(useService(IComputerDirectory).store);
  const tasks = state.thread.backgroundTasks ?? [];
  if (!tasks.length) return null;

  const computer = directory.computers.find(
    (item) => item.computerId === state.thread.agentComputerId,
  );
  const computerPaused =
    directory.synced &&
    Boolean(computer) &&
    computerPresence(computer!, true) === "offline";

  return (
    <ul className="chat-bg-tasks" aria-label={t("agent.backgroundTasks.listAria")}>
      {tasks.map((task) => {
        const stopping = state.stoppingTaskIds.includes(task.id);
        const tone: TaskTone = computerPaused
          ? "paused"
          : holdsCompletion(task)
            ? "waiting"
            : "running";
        const { label, isMono } = formatTaskLabel(task);
        const badgeLabel =
          tone === "paused"
            ? t("agent.backgroundTasks.paused")
            : t(kindLabelKeys[task.kind] ?? kindLabelKeys.other);
        const actionLabel = computerPaused
          ? t("agent.backgroundTasks.remove")
          : t("agent.backgroundTasks.stop");
        return (
          <li
            key={task.id}
            className="chat-bg-task"
            data-tone={tone}
            data-kind={task.kind || "other"}
          >
            <span className="chat-bg-task__badge">
              {tone === "waiting" ? <span className="chat-bg-task__dot" aria-hidden="true" /> : null}
              <span>{badgeLabel}</span>
            </span>
            <OverflowTooltip
              label={task.command || task.description}
              alwaysShow={Boolean((task.command || task.description) && (task.command || task.description) !== label)}
            >
              <span
                className={
                  isMono ? "chat-bg-task__label chat-bg-task__label--mono" : "chat-bg-task__label"
                }
              >
                {label}
              </span>
            </OverflowTooltip>
            <Button
              size="xs"
              variant="ghost"
              className="chat-bg-task__stop"
              disabled={!!state.thread.readOnlyReason || stopping}
              onClick={() => void service.stopBackgroundTask(task.id)}
            >
              {stopping ? t("agent.backgroundTasks.stopping") : actionLabel}
            </Button>
          </li>
        );
      })}
    </ul>
  );
}

function holdsCompletion(task: Pick<BackgroundTask, "kind">): boolean {
  return task.kind === "subagent" || task.kind === "other";
}

function formatTaskLabel(task: Pick<BackgroundTask, "kind" | "description" | "command">): {
  label: string;
  isMono: boolean;
} {
  const command = (task.command ?? "").trim();
  const description = (task.description ?? "").trim();
  if (description && description !== command) {
    return { label: description, isMono: false };
  }
  const raw = command || description;
  if (!raw) return { label: "", isMono: false };
  const isMono = Boolean(command) || task.kind === "command" || task.kind === "monitor";
  return { label: isMono ? stripShellWrapper(raw) : raw, isMono };
}

function stripShellWrapper(raw: string): string {
  const match = SHELL_WRAPPER_RE.exec(raw);
  let inner = match ? match[1]!.trim() : raw;
  if (
    inner.length >= 2 &&
    ((inner.startsWith("'") && inner.endsWith("'")) ||
      (inner.startsWith('"') && inner.endsWith('"')))
  ) {
    inner = inner.slice(1, -1).trim();
  }
  return inner.split(/\r?\n/, 1)[0]?.trim() || raw;
}
