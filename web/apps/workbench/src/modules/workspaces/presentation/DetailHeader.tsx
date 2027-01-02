import { useDokodI18n } from "../../../i18n";
import { workspaceStatusTone } from "../domain/workspace";

const statusDot = {
  success: "green",
  warning: "amber",
  pending: "blue",
  destructive: "red",
  muted: "neutral",
} as const;

/** Dot color for a Workspace status. Shared by the computer and workspace pages. */
export type WorkspaceStatusTone = "neutral" | "green" | "blue" | "amber" | "red";

export function workspaceStatusDot(status: string): WorkspaceStatusTone {
  return statusDot[workspaceStatusTone(status)];
}

export interface DetailHeaderModel {
  failure?: string;
}

/** Workspace failure notice above the tabs; the heading and its name block are gone. */
export function DetailHeader({ failure }: DetailHeaderModel) {
  const { t } = useDokodI18n();
  if (!failure) return null;
  return (
    <p className="mx-4 mt-2 mb-0 truncate type-meta text-[var(--text-tertiary)]">
      {t(failure)}
    </p>
  );
}
