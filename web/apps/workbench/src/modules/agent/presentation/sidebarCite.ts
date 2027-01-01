import { toast } from "@dokod/ui-system/components/sonner";
import { t } from "../../../i18n";
import type { SidebarCiteTarget } from "../../web-preview/contract";
import {
  citeSidebarAttachment,
  type CiteSidebarAttachmentOutcome,
} from "../application/citeSidebarAttachment";
import type { ThreadService } from "../contract";
import { errorMessage } from "../domain/models";

/** Adds a previewed file to a thread's composer and says why when it cannot. */
export function citeToThreadComposer(
  service: ThreadService,
  target: SidebarCiteTarget,
): Promise<boolean> | boolean {
  const handleOutcome = (outcome: CiteSidebarAttachmentOutcome): boolean => {
    if (outcome.ok) {
      service.focusComposer();
      return true;
    }
    if (outcome.reason === "not_accepting_input") {
      toast.info(t("agent.errors.threadNotAcceptingInput"));
    } else {
      const error = outcome.reason === "read_failed"
        ? t("agent.conversation.citeReadFailed")
        : errorMessage(outcome.error);
      toast.error(t("agent.conversation.citeAddFailed", { error }));
    }
    return false;
  };
  const outcome = citeSidebarAttachment(target, {
    attachments: service.historicalAttachments,
    composer: service,
    fallbackFileName: () => t("agent.conversation.fileFallbackName"),
  });
  return outcome instanceof Promise ? outcome.then(handleOutcome) : handleOutcome(outcome);
}
