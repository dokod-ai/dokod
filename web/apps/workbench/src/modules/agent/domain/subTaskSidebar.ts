import type { CompanionSidebarContent } from "../../companion-sidebar/contract";

export const SUBTASK_SIDEBAR_KIND = "subtask" as const;

export interface SubTaskSidebarPayload {
  readonly rootThreadId: string;
  readonly childId: string;
  readonly title?: string;
  readonly agentKey?: string;
  readonly parentTitle?: string;
  /** Opened from another subtask's page, which sits right below it in the sidebar history. */
  readonly nested?: boolean;
  /** True when opened from a read-only parent conversation. */
  readonly readOnly?: boolean;
}

export function createSubTaskSidebarContent(
  rootThreadId: string,
  childId: string,
  title?: string,
  agentKey?: string,
  parent?: { title?: string; nested?: boolean; readOnly?: boolean },
): CompanionSidebarContent<typeof SUBTASK_SIDEBAR_KIND, SubTaskSidebarPayload> {
  const root = rootThreadId.trim();
  const child = childId.trim();
  return {
    kind: SUBTASK_SIDEBAR_KIND,
    key: `${root}:${child}`,
    payload: {
      rootThreadId: root,
      childId: child,
      title,
      agentKey,
      parentTitle: parent?.title,
      nested: parent?.nested,
      readOnly: parent?.readOnly,
    },
  };
}
