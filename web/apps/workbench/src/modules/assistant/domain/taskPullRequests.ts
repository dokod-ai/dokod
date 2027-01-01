import type { TaskPullRequest } from "@dokod/sdk";
export {
  taskPullRequestGlyph,
  type TaskPullRequestGlyph,
} from "../../../shared/outputSearchItems";

/**
 * The pull request a task row shows: the newest link that is still open or
 * merged, otherwise the newest link. Server lists links newest first.
 */
export function primaryTaskPullRequest(
  pullRequests: readonly TaskPullRequest[] | undefined,
): TaskPullRequest | undefined {
  if (!pullRequests?.length) return undefined;
  return pullRequests.find((pr) => pr.state !== "TASK_PULL_REQUEST_STATE_CLOSED") ?? pullRequests[0];
}
