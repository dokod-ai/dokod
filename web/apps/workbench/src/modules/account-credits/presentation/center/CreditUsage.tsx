import {
  useDokodI18n,
  formatLocaleDateTime,
  type DokodTranslateFn,
} from "../../../../i18n";
import { money, points, displayDate } from "./format";
import { Suspense, useRef, useState, type RefObject } from "react";
import { preloadableLazy } from "../../../../shared/preloadableLazy";
import { Button } from "@dokod/ui-system/components/button";
import { CreditsIcon } from "@dokod/ui-system/icons/system-icons";
import { Card } from "@dokod/ui-system/components/card";
import { Popover, PopoverContent, PopoverTrigger } from "@dokod/ui-system/components/popover";
import { OverflowTooltip, QuickTooltip, Tooltip, TooltipContent, TooltipTrigger } from "@dokod/ui-system/components/tooltip";
import { SegmentBar } from "@dokod/ui-system/components/segment-bar";
import {
  CalendarLinedIcon,
  CreditCardLinedIcon,
  DownloadIcon,
  OpenLinkLinedIcon,
} from "@dokod/ui-system/icons";
import {
  CopyText,
  LoadingRows,
  Pager,
  Records,
  RecordTime,
  ResourceView,
  useCenter,
  useCenterState,
} from "./Common";
import { distinctModelLabels, fullModelLabel, shortModelLabel } from "../../../../shared/chat/compactModelLabel";
import { ModelLabel } from "../../../../shared/chat/ModelLabel";
import { hasNoCredits } from "../../domain/credits";
import { CreditsEmptyBox } from "../CreditsEmptyBox";
import {
  customPeriod,
  usageDetails,
  dateTime,
  paidMinor,
} from "../../domain/center";
import type { Bill } from "@dokod/sdk/account-center";

const datePicker = preloadableLazy(() =>
  import("@dokod/ui-system/components/date-picker").then(mod => ({ default: mod.DatePicker })),
);
const warmDates = () => { void datePicker.preload().catch(() => undefined); };

function DateFilter() {
  const { t } = useDokodI18n();
  const weekday = (n: number) => formatLocaleDateTime(new Date(2026, 0, 4 + n), { weekday: "short" });
  const state = useCenterState(),
    session = useCenter();
  const [open, setOpen] = useState(false);
  const [range, setRange] = useState(state.usageDates);
  const custom = state.days === "custom";
  const valid = customPeriod(range.start, range.end);
  return (
    <Popover
      open={open}
      onOpenChange={next => {
        if (next) setRange(state.usageDates);
        setOpen(next);
      }}
    >
      <QuickTooltip label={t("accountCenter.range")} disabled={open}>
        <PopoverTrigger asChild>
          <Button
            variant={custom ? "secondary" : "ghost"}
            size="icon-sm"
            onFocus={warmDates}
            onPointerEnter={warmDates}
            aria-label={t("accountCenter.range")}
          >
            <CalendarLinedIcon size={16} />
          </Button>
        </PopoverTrigger>
      </QuickTooltip>
      <PopoverContent
        align="end"
        collisionPadding={12}
        mobilePresentation="anchored"
        className="dokod-center-pop"
      >
        <strong>{t("accountCenter.range")}</strong>
        {(["start", "end"] as const).map(key => {
          const label = key === "start" ? t("accountCenter.start") : t("accountCenter.end");
          return (
            <div className="ac-client-choice" key={key}>
              <span>{label}</span>
              <Suspense fallback={null}>
                <datePicker.Component
                  aria-label={label}
                  value={range[key]}
                  minDate={key === "end" ? range.start : undefined}
                  formatDisplayValue={date =>
                    formatLocaleDateTime(date, { year: "numeric", month: "2-digit", day: "2-digit" })
                  }
                  formatMonthLabel={date => formatLocaleDateTime(date, { year: "numeric", month: "long" })}
                  labels={{
                    placeholder: t("automations.schedule.datePlaceholder"),
                    previousMonth: t("automations.schedule.previousMonth"),
                    nextMonth: t("automations.schedule.nextMonth"),
                    clear: t("automations.schedule.clearDate"),
                    today: t("automations.schedule.today"),
                    weekdayLabels: [
                      weekday(0),
                      weekday(1),
                      weekday(2),
                      weekday(3),
                      weekday(4),
                      weekday(5),
                      weekday(6),
                    ],
                  }}
                  onValueChange={value => setRange(old => ({ ...old, [key]: value }))}
                />
              </Suspense>
            </div>
          );
        })}
        {!valid && <p role="alert">{t("accountCenter.dateError")}</p>}
        <div className="ac-dialog-buttons">
          <Button variant="ghost" onClick={() => setRange(state.usageDates)}>
            {t("accountCenter.reset")}
          </Button>
          <Button
            disabled={!valid}
            onClick={() => {
              session.setCustomDates(range.start, range.end);
              setOpen(false);
            }}
          >
            {t("accountCenter.apply")}
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}

export function CreditsHistoryPanel({
  sectionRef,
  overage,
}: {
  sectionRef?: RefObject<HTMLElement | null>;
  /** Credits pay for the plan's minutes once they run out, which the heading then says. */
  overage: boolean;
}) {
  const { t } = useDokodI18n();
  const state = useCenterState(),
    session = useCenter();
  const [reviewExport, setReviewExport] = useState(false);
  const [exportTooltipOpen, setExportTooltipOpen] = useState(false);
  const exportLabelRef = useRef<HTMLSpanElement | null>(null);
  const page = state.usage.data;
  const items = page?.items ?? [];

  const empty = !!page && items.length === 0;
  // A failed read says nothing about the past, so the time filter stays.
  const neverUsed = empty && !state.usage.error && state.everUsedCredits === "no";
  const balance = state.wallet.data?.balance;
  const columns = [
    t("accountCenter.time"),
    t("accountCenter.spent"),
    t("accountCenter.model"),
    t("accountCenter.request"),
  ];
  const machineLabel = t("common.credits.machineMinutesLabel");
  const modelLabels = distinctModelLabels(items.map(row => usageDetails(row, machineLabel).model), id => {
    const full = fullModelLabel(id);
    const short = shortModelLabel(full);
    return short === full ? id : short;
  });
  const rangeLabel = displayDate(state.usageDates.start) + " – " + displayDate(state.usageDates.end);
  const exportLabel = state.busyAction === "export" ? t("accountCenter.working") : t("accountCenter.export");
  const cost = items.reduce((sum, row) => sum + Math.abs(Number(row.total_change_credits)), 0);
  return (
    <section ref={sectionRef}>
      <div className="ac-line ac-history">
          <div className="ac-history-caption">
            <h3>{t("accountCenter.history")}</h3>
            <span aria-live="polite">
              {page && !empty && (
                <>
                  {page.next || page.index ? t("accountCenter.thisPage") : t("accountCenter.total")}{" "}
                  <b>{points(cost)}</b> {t("accountCenter.credits")}
                </>
              )}
            </span>
            {overage && <p>{t("common.credits.help")}</p>}
          </div>
          {!neverUsed && (
            <div className="ac-history-controls">
              <SegmentBar
                ariaLabel={t("accountCenter.range")}
                size="compact"
                role="radiogroup"
                width="auto"
                segments={[
                  { value: "1", label: t("automations.schedule.today") },
                  { value: "7", label: t("accountCenter.days", { n: 7 }) },
                  { value: "30", label: t("accountCenter.days", { n: 30 }) },
                ]}
                value={String(state.days)}
                onValueChange={val => session.changePeriod(Number(val))}
              />
              <DateFilter />
              {!empty && (
                <Popover
                  open={reviewExport}
                  onOpenChange={(open) => {
                    setReviewExport(open);
                    if (open) setExportTooltipOpen(false);
                  }}
                >
                  <Tooltip
                    open={!reviewExport && exportTooltipOpen}
                    onOpenChange={(nextOpen) => {
                      if (!nextOpen || reviewExport) {
                        setExportTooltipOpen(false);
                        return;
                      }
                      const labelEl = exportLabelRef.current;
                      setExportTooltipOpen(Boolean(labelEl && labelEl.getClientRects().length === 0));
                    }}
                  >
                    <TooltipTrigger asChild>
                      <PopoverTrigger asChild>
                        <Button
                          size="sm"
                          variant="outline"
                          className="ac-export"
                          aria-label={exportLabel}
                          disabled={!!state.busyAction || state.usage.busy || !items.length}
                        >
                          <DownloadIcon />
                          <span ref={exportLabelRef}>{exportLabel}</span>
                        </Button>
                      </PopoverTrigger>
                    </TooltipTrigger>
                    <TooltipContent side="bottom">{exportLabel}</TooltipContent>
                  </Tooltip>
                  <PopoverContent
                    align="end"
                    collisionPadding={12}
                    mobilePresentation="anchored"
                    className="dokod-center-pop"
                  >
                    <strong>{t("accountCenter.exportTitle")}</strong>
                    <p>
                      {rangeLabel}
                      <br />
                      {t("accountCenter.exportHint")}
                    </p>
                    <div className="ac-dialog-buttons">
                      <Button variant="ghost" onClick={() => setReviewExport(false)}>
                        {t("common.actions.cancel")}
                      </Button>
                      <Button
                        onClick={() => {
                          setReviewExport(false);
                          void session.exportUsage(columns, machineLabel);
                        }}
                      >
                        {t("accountCenter.export")} CSV
                      </Button>
                    </div>
                  </PopoverContent>
                </Popover>
              )}
            </div>
          )}
        </div>

        {!neverUsed && state.days === "custom" && <p className="ac-current-range">{rangeLabel}</p>}
        <ResourceView id="usage" height={245}>
          {data =>
            neverUsed && balance === undefined && !state.wallet.error ? (
              // Which of the two texts applies depends on the balance.
              <LoadingRows height={245} />
            ) : !data.items.length ? (
              <CreditsEmptyBox
                busy={state.usage.busy}
                label={
                  !neverUsed
                    ? t("accountCenter.noUsage")
                    : hasNoCredits(balance)
                      ? t("accountCenter.noCredits")
                      : t("accountCenter.noCreditUsage")
                }
              />
            ) : (
              <div className="ac-usage-list" aria-busy={state.usage.busy}>
                <Records label={t("accountCenter.history")} className="ac-usage-table" columns={columns}>
                  {data.items.map((row, i) => {
                    const { requestId, model, request, credits } = usageDetails(row, machineLabel);
                    const id = requestId || row.group_id;
                    return (
                      <tr key={row.group_id || i}>
                        <td>
                          <RecordTime date={dateTime(row.first_created_at)} />
                        </td>
                        <td data-unit={t("accountCenter.credits")}>{points(credits)}</td>
                        <td>
                          {model ? <ModelLabel label={model} display={modelLabels.get(model)} /> : "—"}
                        </td>
                        <td>
                          {request && (
                            <Popover>
                              <PopoverTrigger asChild>
                                <Button variant="ghost" size="xs" className="ac-preview">
                                  {request}
                                </Button>
                              </PopoverTrigger>
                              <PopoverContent
                                align="end"
                                className="dokod-center-pop"
                                mobilePresentation="anchored"
                                collisionPadding={12}
                              >
                                <strong>{t("accountCenter.preview")}</strong>
                                <p className="ac-preview-full">{request}</p>
                                {id && (
                                  <span className="ac-copy-row">
                                    <code>{id}</code>
                                    <CopyText
                                      text={id}
                                      label={t("accountCenter.copy", { name: t("accountCenter.requestId") })}
                                    />
                                  </span>
                                )}
                              </PopoverContent>
                            </Popover>
                          )}
                          {id ? (
                            <div className="ac-request">
                              <OverflowTooltip label={id}>
                                <code>{id}</code>
                              </OverflowTooltip>
                              <CopyText
                                text={id}
                                label={t("accountCenter.copy", {
                                  name: t("accountCenter.requestId") + " " + (i + 1),
                                })}
                              />
                            </div>
                          ) : (
                            !request && "—"
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </Records>
                <Pager
                  kind="usage"
                  index={data.index}
                  size={data.size}
                  count={data.items.length}
                  hasNext={!!data.next}
                  busy={state.usage.busy}
                />
              </div>
            )
          }
        </ResourceView>
      </section>
  );
}

const isCredit = (row: Bill) => row.product_type.startsWith("credits_");
function BillSummary({ rows }: { rows: Bill[] }) {
  const { t } = useDokodI18n();
  const summary = (credit?: boolean) => {
    const totals = new Map<string, number>();
    for (const row of rows) {
      if (credit !== undefined && isCredit(row) !== credit) continue;
      const currency = row.currency.toLowerCase();
      totals.set(currency, (totals.get(currency) ?? 0) + paidMinor(row));
    }
    return (
      [...totals].map(([currency, cents]) => money(cents, currency, true)).join(" / ") ||
      money(0, rows[0]?.currency, true)
    );
  };
  return (
    <Card padding="none" className="ac-bills">
      <div>
        {t("accountCenter.paidMonth")}
        <b>{summary()}</b>
      </div>
      <div>
        {t("accountCenter.subscription")}
        <b>{summary(false)}</b>
      </div>
      <div>
        {t("accountCenter.topup")}
        <b>{summary(true)}</b>
      </div>
    </Card>
  );
}

function paymentLabel(row: Bill, t: DokodTranslateFn) {
  if (row.amount_refunded > 0)
    return row.amount_refunded >= row.amount_total ? t("accountCenter.refunded") : t("accountCenter.partial");
  switch (row.payment_status || row.status) {
    case "paid":
    case "succeeded":
      return "";
    case "failed":
      return t("accountCenter.paymentFailed");
    case "expired":
      return t("accountCenter.expired");
    case "refunded":
      return t("accountCenter.refunded");
    case "canceled":
    case "cancelled":
      return t("accountCenter.canceled");
    default:
      return t("accountCenter.unpaid");
  }
}

export function Billing() {
  const { t } = useDokodI18n();
  const session = useCenter(),
    state = useCenterState();
  const month = state.currentMonth;
  return (
    <div className="ac-stack">
      <section>
        <div className="ac-line">
          <div className="flex items-center gap-3">
            <h3>{t("accountCenter.billMonth")}</h3>
            <time className="text-[var(--text-secondary)]" dateTime={month}>
              {formatLocaleDateTime(month + "-01T00:00:00", { year: "numeric", month: "long" })}
            </time>
          </div>
          {state.member.data?.billing_portal_enabled && (
            <Button variant="ghost" size="sm" disabled={!!state.busyAction} onClick={() => void session.portal()}>
              {t("accountCenter.manage")}
              <OpenLinkLinedIcon />
            </Button>
          )}
        </div>
        <ResourceView id="month" height={90}>
          {rows => <BillSummary rows={rows} />}
        </ResourceView>
      </section>
      <section>
        <div className="ac-line">
          <h3>{t("accountCenter.billList")}</h3>
          {state.billing.data?.items.length &&
          state.billing.data.items.every(row => row.currency.toLowerCase() === "usd") ? (
            <span>{t("accountCenter.usd")}</span>
          ) : null}
        </div>
        <ResourceView id="billing" height={230}>
          {data => !data.items.length ? (
            <CreditsEmptyBox busy={state.billing.busy} label={t("accountCenter.noBills")} />
          ) : (
            <>
              <Records
                label={t("accountCenter.billList")}
                columns={[
                  t("accountCenter.time"),
                  t("accountCenter.product"),
                  t("accountCenter.amount"),
                  t("accountCenter.invoice"),
                ]}
                className="ac-bill-table"
              >
                {data.items.map(row => {
                  const Icon = isCredit(row) ? CreditsIcon : CreditCardLinedIcon;
                  const label = paymentLabel(row, t);
                  const name =
                    row.product_type === "membership_subscription"
                      ? t("accountCenter.member", { name: row.product_name })
                      : isCredit(row)
                        ? t("accountCenter.topup") +
                          (row.credits_amount
                            ? " " + points(Number(row.credits_amount)) + " " + t("accountCenter.credits")
                            : "")
                        : row.product_name;
                  return (
                    <tr key={row.id || row.order_no}>
                      <td>
                        <RecordTime date={dateTime(row.time)} />
                      </td>
                      <td>
                        <span>
                          <Icon size={15} />
                          {name}
                        </span>
                      </td>
                      <td>
                        {money(row.amount_total, row.currency, true)}
                        {label && <small>{label}</small>}
                      </td>
                      <td>
                        {row.invoice_available !== false || row.invoice_url || row.invoice_pdf_url ? (
                          <Button
                            size="xs"
                            variant="ghost"
                            className="ac-link"
                            disabled={!!state.busyAction}
                            onClick={() => void session.invoice(row)}
                          >
                            {t("accountCenter.viewInvoice")}
                          </Button>
                        ) : (
                          <small>{t("accountCenter.noInvoice")}</small>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </Records>
              <Pager
                kind="billing"
                index={data.index}
                size={data.size}
                count={data.items.length}
                hasNext={!!data.next}
                busy={state.billing.busy}
              />
            </>
          )}
        </ResourceView>
      </section>
    </div>
  );
}
