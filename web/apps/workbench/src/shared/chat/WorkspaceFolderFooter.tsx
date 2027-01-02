import { Button } from "@dokod/ui-system/components/button";
import { useDokodI18n } from "../../i18n";
import type { FixedWorkspace } from "./useFixedWorkspace";
import { WorkspacePlaceIcon } from "./WorkspaceFolderParts";

/** Stands for the name in the translated text, which is then split around it. */
const NAME_SLOT = "\uE000";

export function WorkspaceFolderFooter({ fixed }: { fixed: FixedWorkspace }) {
  const { t } = useDokodI18n();
  const { targetName: name } = fixed;
  // The pinned place has nothing to confirm; its row already says it is pinned.
  const target = fixed.targetPinned ? null : fixed.target;
  const label = !target
    ? t("assistant.developer.fixedWorkspace.pickHint")
    : fixed.pinned
      ? t("assistant.developer.fixedWorkspace.change", { name: NAME_SLOT })
      : t("assistant.developer.fixedWorkspace.use", { name: NAME_SLOT });
  const [before = "", after = ""] = label.split(NAME_SLOT);
  // The icon goes outside the quotation mark some languages put around the name.
  const quote = /[“„«「"]?$/.exec(before)?.[0] ?? "";

  return (
    <div className="chat-workspace-confirm">
      <span className="chat-workspace-confirm__label" aria-live="polite" title={target?.path || undefined}>
        {target ? (
          <>
            <span>{before.slice(0, before.length - quote.length)}</span>
            <WorkspacePlaceIcon folder={target} computer={fixed.targetComputer} size={15} />
            <span className="chat-workspace-confirm__name">{quote + name}</span>
            <span>{after}</span>
          </>
        ) : (
          <span className="chat-workspace-confirm__name">{label}</span>
        )}
      </span>
      <Button
        type="button"
        size="sm"
        disabled={!target}
        onMouseDown={(event) => event.preventDefault()}
        onClick={fixed.confirm}
      >
        {t("common.actions.confirm")}
        <kbd aria-hidden>↵</kbd>
      </Button>
    </div>
  );
}
