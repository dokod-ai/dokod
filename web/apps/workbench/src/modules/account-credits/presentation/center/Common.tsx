import { day, displayDate } from "./format";
import { useDokodI18n } from "../../../../i18n";
import { useContext, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "@dokod/ui-system/components/button";
import { CopyStateIcon } from "@dokod/ui-system/components/copy-feedback";
import { Dialog, DialogContent, DialogTitle } from "@dokod/ui-system/components/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@dokod/ui-system/components/select";
import { Skeleton } from "@dokod/ui-system/components/skeleton";
import { QuickTooltip, Tooltip, TooltipContent, TooltipTrigger } from "@dokod/ui-system/components/tooltip";
import type { AccountCreditsService } from "../../contract";
import type { CenterData, Dataset, Resource } from "../../domain/center";
import { ChevronRightIcon, CloseIcon, CopyIcon, SuccessFilledIcon } from "@dokod/ui-system/icons";
import { useCopyFeedback } from "../../../../shared/useCopyFeedback";
import { usePaneSnapshot } from "../../../../shared/useVisibleSnapshot";
import { CenterContext } from "./centerContext";

export function CopyText({ text, label }: { text: string; label: string }) {
  const { t } = useDokodI18n();
  const { copied, copy } = useCopyFeedback({
    copiedLabel: t("common.actions.copied"),
    failedLabel: t("accountCenter.copyError"),
  });
  return (
    <QuickTooltip label={copied ? t("common.actions.copied") : label}>
      <Button
        size="icon-sm"
        variant="ghost"
        className="ac-copy"
        aria-label={copied ? t("common.actions.copied") : label}
        onClick={event => void copy(text, { anchor: event.currentTarget })}
      >
        <CopyStateIcon copied={copied} idleIcon={<CopyIcon size={14} />} />
      </Button>
    </QuickTooltip>
  );
}

export function Details({ rows }: { rows: ReadonlyArray<readonly [string, ReactNode]> }) {
  return (
    <dl className="ac-details">
      {rows.map(([key, value]) => (
        <div key={key}>
          <dt>{key}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Dims a dialog of the plans page too: that page is itself a dialog on the layer these open on. */
export const overPlans = "z-[var(--z-dialog-nested)]!";

/** Heads a dialog that says something was bought or changed. */
export const DoneMark = () => <SuccessFilledIcon className="ac-done-mark" aria-hidden size={44} />;

type DetailDialogProps = {
  title: string;
  appearance?: "quote" | "receipt" | "review" | "switch";
  artwork?: ReactNode;
  children: ReactNode;
  note: string;
  /** What the change costs the owner, said after the note. */
  warning?: string;
  onClose(): void;
  confirm?: string;
  cancel?: string;
  onConfirm?(): void;
  disabled?: boolean;
  busy?: boolean;
  /** The dialog says what was done: a success mark, and one button to acknowledge it. */
  done?: boolean;
  error?: string;
};

export function DetailDialog({
  appearance,
  artwork,
  title,
  children,
  note,
  warning,
  onClose,
  confirm,
  cancel,
  onConfirm,
  disabled,
  busy,
  done,
  error,
}: DetailDialogProps) {
  const { t } = useDokodI18n();
  const noteFirst = appearance === "receipt" || appearance === "switch";
  // These conditionally mounted details leave the tree with their data. Restore
  // the invoking button before unmount, including when Esc dismissed the detail.
  const content = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const origin = document.activeElement;
    const dialog = content.current;
    const initial = dialog?.querySelector<HTMLInputElement>("input:enabled") ?? dialog;
    initial?.focus({ preventScroll: true });
    return () => {
      if (origin instanceof HTMLElement && origin.isConnected && dialog?.contains(document.activeElement)) {
        origin.focus({ preventScroll: true });
      }
    };
  }, []);
  return (
    <Dialog
      open
      onOpenChange={open => {
        if (!open && !busy) onClose();
      }}
    >
      <DialogContent
        ref={content}
        layer="nested"
        overlayClassName={overPlans}
        showCloseButton={!busy}
        className="dokod-center-detail"
        closeLabel={t("common.actions.close")}
        aria-describedby={undefined}
        data-appearance={appearance}
        data-done={done || undefined}
      >
        {done && (artwork ?? <DoneMark />)}
        <DialogTitle>{title}</DialogTitle>
        {!noteFirst && children}
        {note && <p>{note}</p>}
        {noteFirst && children}
        {warning && <p data-testid="dialog-warning">{warning}</p>}
        {error && (
          <p role="alert" className="ac-notice-error">
            {error}
          </p>
        )}
        <div className="ac-dialog-buttons">
          <Button disabled={busy} variant={onConfirm ? (appearance === "switch" ? "outline" : "ghost") : done ? "default" : "secondary"} onClick={onClose}>
            {cancel ?? t(onConfirm ? "common.actions.cancel" : done ? "accountCenter.order.done" : "common.actions.close")}
          </Button>
          {onConfirm && (
            <Button disabled={disabled || busy} aria-busy={busy} onClick={onConfirm}>
              {busy ? t("accountCenter.working") : confirm}
            </Button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

export function RecordTime({ date }: { date: string }) {
  return (
    <time dateTime={date.replace(" ", "T")}>
      {displayDate(date.slice(0, 10))}
      <span>{date.slice(-5)}</span>
    </time>
  );
}

export function Records({
  label,
  columns,
  children,
  className,
}: {
  label: string;
  columns: ReactNode[];
  children: ReactNode;
  className: string;
}) {
  return (
    <table className={"ac-table " + className} aria-label={label}>
      <thead>
        <tr>
          {columns.map((name, i) => (
            <th
              key={i}
              scope="col"
              data-extra={className === "ac-key-table" && i === 0 ? columns[1] : undefined}
            >
              {name}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>{children}</tbody>
    </table>
  );
}

/** A chart of one column per day; `label` says what a column stands for. */
export function DayColumns({ title, busiest, days, children }: {
  title: string;
  busiest: string;
  days: readonly { date: string; label: string; column: ReactNode }[];
  children?: ReactNode;
}) {
  const [selectedDate, selectDate] = useState("");
  const active = days.findIndex(d => d.date === selectedDate);
  const columns = useRef<HTMLOListElement>(null);
  return (
    <figure className="ac-days">
      <figcaption>
        {title}
        <span aria-live="polite">{days[active]?.label ?? busiest}</span>
      </figcaption>
      <ol ref={columns}>
        {days.map(({ date, label, column }, index) => (
          <li key={date}>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  className="ac-day"
                  variant="ghost"
                  size="xs"
                  aria-label={label}
                  aria-pressed={active === index}
                  tabIndex={index === Math.max(0, active) ? 0 : -1}
                  onFocus={() => selectDate(date)}
                  onClick={() => selectDate(date)}
                  onKeyDown={event => {
                    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
                    event.preventDefault();
                    const next = index + (event.key === "ArrowLeft" ? -1 : 1);
                    columns.current?.children[next]?.querySelector("button")?.focus();
                  }}
                >
                  {column}
                </Button>
              </TooltipTrigger>
              <TooltipContent>{label}</TooltipContent>
            </Tooltip>
          </li>
        ))}
      </ol>
      <div className="ac-days-range" aria-hidden>
        <span>{day(days[0]!.date)}</span>
        <span>{day(days[days.length - 1]!.date)}</span>
      </div>
      {children}
    </figure>
  );
}

export function useCenter() {
  const value = useContext(CenterContext);
  if (!value) throw new Error("Account center unavailable");
  return value;
}
export function useCenterState() {
  return usePaneSnapshot(useCenter().store);
}

/** Its children once the account's session is there. */
export function CenterSession({ credits, children }: { credits: AccountCreditsService; children: ReactNode }) {
  const { t } = useDokodI18n();
  const { ready, failed } = usePaneSnapshot(credits.panel);
  const session = ready ? credits.session : null;
  if (failed)
    return (
      <div role="alert" className="ac-data-error">
        {t("accountCenter.failed")}
        <Button size="sm" variant="outline" onClick={() => credits.retryCenter()}>
          {t("common.actions.retry")}
        </Button>
      </div>
    );
  if (!session) return <LoadingRows height={180} />;
  return <CenterContext.Provider value={session}>{children}</CenterContext.Provider>;
}

/** What the last action could not do, or a page the browser would not open. */
export function Feedback() {
  const { t } = useDokodI18n();
  const state = useCenterState(),
    session = useCenter();
  if (!state.actionError && !state.notice) return null;
  return (
    <div className="ac-feedback" role={state.actionError ? "alert" : "status"}>
      <span className={state.actionError ? "ac-notice-error" : undefined}>{t(state.actionError || state.notice)}</span>
      {state.externalLink && (
        <Button asChild size="sm" variant="outline">
          <a href={state.externalLink} target="_blank" rel="noopener noreferrer">
            {t("accountCenter.open")}
          </a>
        </Button>
      )}
      <Button
        size="icon-sm"
        variant="ghost"
        aria-label={t("accountCenter.dismiss")}
        disabled={!!state.busyAction}
        onClick={() => session.dismissFeedback()}
      >
        <CloseIcon />
      </Button>
    </div>
  );
}

export function LoadingRows({ height = 110 }: { height?: number }) {
  const { t } = useDokodI18n();
  return (
    <div className="ac-place" role="status" aria-label={t("common.status.loading")}>
      <Skeleton className="w-full" style={{ height }} />
    </div>
  );
}

export function ResourceView<K extends Dataset>({
  id,
  children,
  height,
}: {
  id: K;
  children: (data: CenterData[K]) => ReactNode;
  height?: number;
}) {
  const { t } = useDokodI18n();
  const session = useCenter();
  const cell = useCenterState()[id] as Resource<CenterData[K]>;
  return (
    <>
      {cell.error && (
        <div role="alert" className="ac-data-error" aria-busy={cell.busy}>
          {t(cell.error)}
          {cell.data ? t("accountCenter.stale") : ""}
          <Button size="sm" variant="outline" disabled={cell.busy} onClick={() => void session.read(id)}>
            {cell.busy ? t("common.status.loading") : t("common.actions.retry")}
          </Button>
        </div>
      )}
      {cell.data !== undefined ? children(cell.data) : !cell.error && <LoadingRows height={height} />}
    </>
  );
}

export function Pager({
  kind,
  index,
  size,
  hasNext,
  busy,
  count,
}: {
  kind: "usage" | "billing";
  index: number;
  size: number;
  hasNext: boolean;
  busy: boolean;
  count: number;
}) {
  const { t } = useDokodI18n();
  const session = useCenter();
  return (
    <div className="ac-pager">
      <span>{count > 0 ? index * size + 1 + "–" + (index * size + count) : t("accountCenter.noRows")}</span>
      <Select
        value={String(size)}
        disabled={busy}
        onValueChange={value => session.changePage(kind, 0, Number(value))}
      >
        <SelectTrigger aria-label={t("accountCenter.perPage")}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {[5, 10, 20].map(n => (
            <SelectItem key={n} value={String(n)}>
              {t("accountCenter.pageSize", { n })}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Button
        size="icon-sm"
        variant="ghost"
        aria-label={t("accountCenter.prev")}
        disabled={!index || busy}
        onClick={() => session.changePage(kind, index - 1)}
      >
        <ChevronRightIcon className="rotate-180" />
      </Button>
      <span aria-live="polite">{index + 1}</span>
      <Button
        size="icon-sm"
        variant="ghost"
        aria-label={t("accountCenter.next")}
        disabled={!hasNext || busy}
        onClick={() => session.changePage(kind, index + 1)}
      >
        <ChevronRightIcon />
      </Button>
    </div>
  );
}
