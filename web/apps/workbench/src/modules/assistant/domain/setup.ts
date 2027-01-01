import { t } from "../../../i18n";

/** dokod setup state: a reset Router exists, but its retained profile cannot be read. */
export const retainedProfileUnavailable = "retained_profile_unavailable";
export const retainedTargetUnavailable = "retained_target_unavailable";
/** A Router summary the server did not check (a side conversation); not "ready", not a problem. */
export const setupUnchecked = "unchecked";

/**
 * Why the next Web send cannot set up a Router, or "" when it can or a Router
 * is current. A reset history without a readable profile offers neither the
 * first-use selection nor a replacement, so the page explains instead of asking.
 */
export function setupBlocker(agent: { readonly mainRouterConversationId: string; readonly setupState: string } | null): string {
  if (!agent || agent.mainRouterConversationId) return "";
  if (agent.setupState === retainedProfileUnavailable) return t("assistant.errors.retainedProfileUnavailable");
  return "";
}
