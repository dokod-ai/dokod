import { toast } from "@dokod/ui-system/components/sonner";
import type { CreditsNoticePort } from "../../ports/accountCreditsPort";

const prefix = "dokod.creditsNotice.";

function storage(): Storage | null {
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null;
  }
}

/** Remembers shown notices in localStorage; without storage a notice may show again next visit. */
export function createBrowserCreditsNotices(): CreditsNoticePort {
  return {
    shown(key) {
      try {
        return storage()?.getItem(prefix + key) === "1";
      } catch {
        return false;
      }
    },
    remember(key) {
      try {
        storage()?.setItem(prefix + key, "1");
      } catch {
        // Storage full or blocked: the notice may show again, which is harmless.
      }
    },
    show({ message, action, run }) {
      const id = toast.info(message, { action: { label: action, onClick: run } });
      return () => toast.dismiss(id);
    },
    error(message) {
      toast.error(message);
    },
  };
}
