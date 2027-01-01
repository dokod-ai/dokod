import { createContext, useCallback, useContext, useId, useLayoutEffect, useState, type HTMLAttributes, type ReactNode } from "react";
import { BareIconButton } from "@dokod/ui-system/components/bare-icon-button";
import { Button } from "@dokod/ui-system/components/button";
import { ArrowRightIcon, CloseIcon, WarningLinedIcon } from "@dokod/ui-system/icons/system-icons";
import { useDokodI18n } from "../i18n";

type Entry = { id: string; priority: number };
type Queue = { entries: Entry[]; active: string; register(entry: Entry): () => void; next(): void };
const NoticeContext = createContext<Queue | null>(null);

// Notices can resolve independently (including lazy disk metrics). Keep their data owners
// mounted and register just the visible candidates, never their content or callbacks.
export function NoticeGroup({ children }: { children: ReactNode }) {
  const [{ entries, active }, setQueue] = useState<{ entries: Entry[]; active: string }>({ entries: [], active: "" });
  const register = useCallback((entry: Entry) => {
    setQueue(({ entries, active }) => ({
      active: !entries.length || entry.priority < entries[0]!.priority ? entry.id : active,
      entries: [...entries, entry].sort((a, b) => a.priority - b.priority),
    }));
    return () => setQueue(({ entries, active }) => {
      const remaining = entries.filter(item => item.id !== entry.id);
      const index = entries.findIndex(item => item.id === entry.id);
      return { entries: remaining, active: active === entry.id ? (remaining[index] ?? remaining[0])?.id ?? "" : active };
    });
  }, []);
  const next = () => setQueue(({ entries, active }) => {
    const index = entries.findIndex(item => item.id === active);
    return { entries, active: (entries[index + 1] ?? entries[0])?.id ?? "" };
  });
  return <NoticeContext.Provider value={{ entries, active, register, next }}>{children}</NoticeContext.Provider>;
}

const priority = { danger: 1, warning: 2, neutral: 3, syncing: 3, info: 3, success: 3 };
type Props = HTMLAttributes<HTMLDivElement> & {
  tone: keyof typeof priority;
  icon?: ReactNode;
  required?: boolean;
  urgent?: boolean;
  dismissible?: boolean;
  onDismiss?(): void;
  closeLabel?: string;
};

export function NoticeBanner({ tone, icon, required, urgent, dismissible = true, onDismiss, closeLabel, children, className = "", ...props }: Props) {
  const { t } = useDokodI18n();
  const queue = useContext(NoticeContext);
  const register = queue?.register;
  const id = useId();
  const [hidden, setHidden] = useState(false);
  const rank = required ? -1 : urgent ? 0 : priority[tone];
  useLayoutEffect(() => {
    if (!hidden) return register?.({ id, priority: rank });
  }, [hidden, id, rank, register]);
  if (hidden || (queue && queue.active !== id)) return null;
  const count = queue?.entries.length ?? 1;
  const position = (queue?.entries.findIndex(entry => entry.id === id) ?? 0) + 1;
  const leadIcon = icon === undefined ? <WarningLinedIcon size={14} aria-hidden /> : icon;
  const next = queue && count > 1 ? queue.next : null;
  return (
    <div {...props} className={`notice-banner type-small ${className}`} data-tone={tone}>
      {(Boolean(leadIcon) || next) && (
        <div className="notice-banner__lead">
          {leadIcon}
          {next && (
            <Button type="button" variant="ghost" size="xs" className="notice-banner__next tabular-nums"
              aria-label={t("common.chat.recovery.nextNotice", { position, count })} onClick={next}>
              {position}/{count}<ArrowRightIcon size={12} aria-hidden />
            </Button>
          )}
        </div>
      )}
      {children}
      {!required && dismissible && (
        <BareIconButton className="notice-banner__close" aria-label={closeLabel ?? t("common.actions.close")}
          onClick={onDismiss ?? (() => setHidden(true))}>
          <CloseIcon size={14} aria-hidden />
        </BareIconButton>
      )}
    </div>
  );
}
