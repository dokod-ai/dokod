import "./dispatchKindBadge.css";
import { TaskIcon } from "@dokod/ui-system/icons/system-icons";

/** Generic task badge with monochrome ink from assistant.css `.dokod-dispatch-kind`. */
export function DispatchKindBadge() {
  return (
    <span className="dokod-dispatch-kind" aria-hidden>
      <TaskIcon size={12} />
    </span>
  );
}
