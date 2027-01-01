import { Fragment, useMemo, useRef, useState, type ReactNode } from "react";
import type { AccountTokenUsage, TokenCounts } from "@dokod/sdk";
import { Button } from "@dokod/ui-system/components/button";
import { Empty, EmptyDescription } from "@dokod/ui-system/components/empty";
import { SegmentBar } from "@dokod/ui-system/components/segment-bar";
import { QuickTooltip } from "@dokod/ui-system/components/tooltip";
import { playUiSound } from "@dokod/ui-system/sound";
import { ChevronRightIcon } from "@dokod/ui-system/icons";
import { formatLocaleNumber, useDokodI18n } from "../../../../i18n";
import { AgentAvatar } from "../../../../shared/chat/agentArtwork";
import { ComposerModelBrandIcon } from "../../../../shared/chat/ModelBrandIcon";
import { agentDisplayName } from "../../../agent-management/contract";
import { tokensByAgent } from "../../domain/tokenAgents";
import { tokenCostUsd, tokensCostUsd } from "../../domain/tokenPrices";
import { trendDays, trendTotal } from "../../domain/tokenTrend";
import {
  cacheHitRate,
  newInputTokens,
  sumTokens,
  tokensByDay,
  tokensByModel,
  totalTokens,
  type TokenDay,
  type TokenModelRow,
} from "../../domain/tokenUsage";
import { distinctModelLabels, fullModelLabel, shortModelLabel } from "../../../../shared/chat/compactModelLabel";
import { ModelLabel } from "../../../../shared/chat/ModelLabel";
import { Records, ResourceView, useCenterState } from "./Common";
import { day, usageCost } from "./format";
import { TokenTrend, UsageSeriesIcon } from "./TokenTrend";
import "./tokenUsage.css";

function Count({ value }: { value: number }) {
  return <data value={value}>{formatLocaleNumber(value)}</data>;
}

function OverviewCount({ value }: { value: number }) {
  if (value < 1_000_000) return <Count value={value} />;
  const billions = value >= 1_000_000_000;
  const scaled = value / (billions ? 1_000_000_000 : 1_000_000);
  return (
    <QuickTooltip label={formatLocaleNumber(value)} onceKey={false}>
      <data value={value}>
        {formatLocaleNumber(scaled, { maximumFractionDigits: 2 })}{billions ? "b" : "m"}
      </data>
    </QuickTooltip>
  );
}

const splits = ["router", "tasks"] as const;

/** Top KPI strip (total tokens, cost, cache hit rate, router/tasks split) above the full-width daily trend. */
function Overview({ days, totals, totalCost, selected, onDay }: {
  days: readonly TokenDay[];
  totals: TokenCounts;
  totalCost: number | undefined;
  selected: string;
  onDay(date: string): void;
}) {
  const { t } = useDokodI18n();
  const { tokenTrend } = useCenterState();
  const trend = tokenTrend.data && trendDays(days, tokenTrend.data);
  const hitRate = cacheHitRate(totals);
  const empty = totalTokens(totals) === 0;
  return (
    <section className="ac-token-overview">
      <div className="ac-token-kpis">
        <div className="ac-token-kpi">
          <span className="ac-token-kpi-label">{t("accountCenter.usageReport.totalTokens")}</span>
          <strong className="ac-token-kpi-value">
            <OverviewCount value={totalTokens(totals)} />
          </strong>
        </div>
        <div className="ac-token-kpi">
          <span className="ac-token-kpi-label">{t("accountCenter.usageReport.totalCost")}</span>
          <QuickTooltip label={empty || totalCost === undefined ? t("accountCenter.usageReport.noCost") : undefined}>
            <strong
              className="ac-token-kpi-value"
              data-missing={empty || totalCost === undefined ? "true" : undefined}
            >
              {empty ? "—" : usageCost(totalCost)}
            </strong>
          </QuickTooltip>
        </div>
        <div className="ac-token-kpi">
          <span className="ac-token-kpi-label">{t("accountCenter.usageReport.hitRate")}</span>
          <QuickTooltip label={hitRate === undefined ? t("accountCenter.usageReport.noRate") : undefined}>
            <strong
              className="ac-token-kpi-value"
              data-missing={hitRate === undefined ? "true" : undefined}
            >
              {hitRate === undefined ? "—" : formatLocaleNumber(hitRate, { style: "percent", maximumFractionDigits: 1 })}
            </strong>
          </QuickTooltip>
        </div>
        <div className="ac-token-kpi ac-token-kpi-split">
          <dl>
            {splits.map(key => {
              const total = trend ? trendTotal(trend, key) : null;
              return (
                <div key={key} data-tone={key}>
                  <dt>
                    <UsageSeriesIcon kind={key} size={14} />
                    <span>{t("accountCenter.usageReport." + key)}</span>
                  </dt>
                  <dd>{total === null ? "—" : <OverviewCount value={total} />}</dd>
                </div>
              );
            })}
          </dl>
        </div>
      </div>
      <div className="ac-token-trend">
        <ResourceView id="tokenTrend" height={276}>
          {data => {
            const series = trendDays(days, data);
            if (series.some(row => row.total > 0 || row.partial || row.router === null || row.tasks === null)) {
              return <TokenTrend key={days.length} days={series} selected={selected} onSelect={onDay} />;
            }
            return (
              <>
                <h3>{t("accountCenter.usageReport.trend")}</h3>
                <Empty variant="boxed">
                  <svg width="34" height="34" viewBox="0 0 34 34" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden>
                    <rect x="4" y="5" width="26" height="24" rx="5" />
                    <path d="M8 22l6-6 5 3 7-9" />
                  </svg>
                  <div>
                    <strong>{t("accountCenter.tokenUsage.lastDays", { n: days.length })} {t("accountCenter.tokenUsage.empty")}</strong>
                    <EmptyDescription>{t("accountCenter.usageReport.noTrend")}</EmptyDescription>
                  </div>
                </Empty>
              </>
            );
          }}
        </ResourceView>
      </div>
    </section>
  );
}

const sourceLabels: Readonly<Record<string, string>> = {
  official_subscription: "accountCenter.tokenUsage.officialSubscription",
  api: "accountCenter.tokenUsage.ownApiKey",
};

function useTokenColumns() {
  const { t } = useDokodI18n();
  return [
    t("accountCenter.tokenUsage.newInput"),
    t("accountCenter.tokenUsage.output"),
    t("accountCenter.usageReport.hitRateColumn"),
  ];
}

function tokenCells(tokens: TokenCounts) {
  const hitRate = cacheHitRate(tokens);
  return (
    <>
      <td><OverviewCount value={newInputTokens(tokens) + tokens.cacheRead} /></td>
      <td><OverviewCount value={tokens.output} /></td>
      <td>{hitRate === undefined ? "—" : formatLocaleNumber(hitRate, { style: "percent", maximumFractionDigits: 1 })}</td>
    </>
  );
}

function CostRecords({ label, first, children }: { label: string; first: string; children: ReactNode }) {
  const { t } = useDokodI18n();
  return (
    <Records
      label={label}
      className="ac-token-table ac-token-models"
      columns={[first, ...useTokenColumns(), t("accountCenter.tokenUsage.cost")]}
    >
      {children}
    </Records>
  );
}

const costCells = (tokens: TokenCounts, cost: number | undefined) => (
  <>
    {tokenCells(tokens)}
    <td>{usageCost(cost)}</td>
  </>
);

/** A model's usage under the day or the Agent it was opened from. */
function ModelRows({ rows, under }: { rows: readonly TokenModelRow[]; under: "day" | "agent" }) {
  const labels = distinctModelLabels(rows.map(row => row.model), id => shortModelLabel(fullModelLabel(id)));
  return rows.map((row, i) => <ModelRow key={i} row={row} under={under} display={labels.get(row.model)!} />);
}

function ModelRow({ row, under, display }: { row: TokenModelRow; under: "day" | "agent"; display: string }) {
  const { t } = useDokodI18n();
  const { agentKey, model, modelSourceKind, tokens } = row;
  return (
    <tr data-nested={under}>
      <td>
        <div>
          {under === "day" ? (
            <AgentAvatar agentKey={agentKey} label="" size={16} />
          ) : (
            <ComposerModelBrandIcon
              value={model}
              label=""
              className="size-3.5"
              fallback={<AgentAvatar agentKey={agentKey} label="" size={14} />}
            />
          )}
          <div className="ac-token-name">
            <b>{model ? <ModelLabel label={model} display={display} /> : t("accountCenter.tokenUsage.unknownModel")}</b>
            <small>
              {under === "day" && <span>{agentDisplayName(agentKey)}</span>}
              {sourceLabels[modelSourceKind] && <span>{t(sourceLabels[modelSourceKind])}</span>}
            </small>
          </div>
        </div>
      </td>
      {costCells(tokens, tokenCostUsd(row))}
    </tr>
  );
}

function isRowTextSelection(row: HTMLElement) {
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed || selection.toString().length === 0) return false;
  return row.contains(selection.anchorNode) || row.contains(selection.focusNode);
}

/** A row that lists its models below when open; a click anywhere on it toggles. */
function ToggleRow({ name, date, tokens, cost, expanded, onToggle }: {
  name: ReactNode;
  date?: string;
  tokens: TokenCounts;
  cost: number | undefined;
  expanded: boolean;
  onToggle(): void;
}) {
  return (
    <tr
      className="ac-token-toggle-row"
      onClick={event => {
        if (event.defaultPrevented || isRowTextSelection(event.currentTarget)) return;
        if (event.target instanceof Element && event.target.closest("button, a")) return;
        playUiSound("tick", { event });
        onToggle();
      }}
    >
      <td>
        <Button
          variant="ghost"
          size="xs"
          className="ac-token-toggle"
          data-day={date}
          aria-expanded={expanded}
          onClick={event => {
            event.stopPropagation();
            onToggle();
          }}
        >
          <ChevronRightIcon />
          {name}
        </Button>
      </td>
      {costCells(tokens, cost)}
    </tr>
  );
}

/** The days with usage, newest first; an open one lists its models. */
function Days({ label, usage, days, open, onOpen }: {
  label: string;
  usage: AccountTokenUsage;
  days: readonly TokenDay[];
  open: string;
  onOpen(date: string): void;
}) {
  const { t } = useDokodI18n();
  return (
    <CostRecords label={label} first={t("accountCenter.usageReport.day")}>
      {days.filter(({ total }) => total > 0).reverse().map(({ date, tokens }) => {
        const models = tokensByModel(usage.entries.filter(entry => entry.date === date));
        const expanded = open === date;
        return (
          <Fragment key={date}>
            <ToggleRow
              name={day(date)}
              date={date}
              tokens={tokens}
              cost={tokensCostUsd(models)}
              expanded={expanded}
              onToggle={() => onOpen(expanded ? "" : date)}
            />
            {expanded && <ModelRows rows={models} under="day" />}
          </Fragment>
        );
      })}
    </CostRecords>
  );
}

/** One row per Agent; each opens on its own to list its models. */
function Agents({ label, usage, open, onOpen }: {
  label: string;
  usage: AccountTokenUsage;
  open: readonly string[];
  onOpen(agentKeys: readonly string[]): void;
}) {
  const { t } = useDokodI18n();
  const agents = useMemo(() => tokensByAgent(usage.entries), [usage]);
  return (
    <CostRecords label={label} first={t("accountCenter.tokenUsage.model")}>
      {agents.map(({ agentKey, tokens, cost, modelCount, models }) => {
        const expanded = open.includes(agentKey);
        return (
          <Fragment key={agentKey}>
            <ToggleRow
              name={
                <>
                  <AgentAvatar agentKey={agentKey} label="" size={16} />
                  <span>{agentDisplayName(agentKey)}</span>
                  <small>{t("accountCenter.tokenUsage.models", { count: modelCount })}</small>
                </>
              }
              tokens={tokens}
              cost={cost}
              expanded={expanded}
              onToggle={() => onOpen(expanded ? open.filter(key => key !== agentKey) : [...open, agentKey])}
            />
            {expanded && <ModelRows rows={models} under="agent" />}
          </Fragment>
        );
      })}
    </CostRecords>
  );
}

type Grouping = "model" | "day";
const groupings: readonly (readonly [Grouping, string])[] = [
  ["model", "accountCenter.tokenUsage.byModel"],
  ["day", "accountCenter.usageReport.byDay"],
];

function Breakdown({ usage }: { usage: AccountTokenUsage }) {
  const { t } = useDokodI18n();
  const [grouping, setGrouping] = useState<Grouping>("model");
  const [openDay, setOpenDay] = useState("");
  const [openAgents, setOpenAgents] = useState<readonly string[]>([]);
  const details = useRef<HTMLElement>(null);
  const days = useMemo(() => tokensByDay(usage), [usage]);
  const models = useMemo(() => tokensByModel(usage.entries), [usage]);
  const totalCost = useMemo(() => tokensCostUsd(models), [models]);
  /** A day picked in the chart opens in the table below. */
  const showDay = (date: string) => {
    if (!days.some(row => row.date === date && row.total > 0)) return;
    setGrouping("day");
    setOpenDay(date);
    requestAnimationFrame(() => {
      const row = details.current?.querySelector<HTMLElement>(`[data-day="${date}"]`);
      row?.focus({ preventScroll: true });
      row?.scrollIntoView({ block: "nearest" });
    });
  };
  const label = t(groupings.find(([value]) => value === grouping)![1]);
  return (
    <>
      <Overview days={days} totals={sumTokens(usage.entries)} totalCost={totalCost} selected={grouping === "day" && days.some(row => row.date === openDay) ? openDay : ""} onDay={showDay} />
      <section ref={details}>
        <div className="ac-line ac-token-details">
          <h3>{t("accountCenter.usageReport.details")}</h3>
          <SegmentBar<Grouping>
            ariaLabel={t("accountCenter.usageReport.details")}
            size="compact"
            role="radiogroup"
            width="auto"
            segments={groupings.map(([value, name]) => ({ value, label: t(name) }))}
            value={grouping}
            onValueChange={setGrouping}
          />
        </div>
        <div className="ac-token-scroll">
          {models.length === 0 ? (
            <CostRecords label={label} first={t(grouping === "model" ? "accountCenter.tokenUsage.model" : "accountCenter.usageReport.day")}>
              <tr><td colSpan={5} className="ac-empty">{t("accountCenter.noUsage")}</td></tr>
            </CostRecords>
          ) : grouping === "model" ? (
            <Agents label={label} usage={usage} open={openAgents} onOpen={setOpenAgents} />
          ) : (
            <Days label={label} usage={usage} days={days} open={openDay} onOpen={setOpenDay} />
          )}
        </div>
      </section>
    </>
  );
}

/** What the account's Agents used lately, for display only. */
export function TokenUsageSection() {
  const { tokenUsage } = useCenterState();
  return (
    <ResourceView id="tokenUsage" height={320}>
      {usage => (
        <div className="ac-token" aria-busy={tokenUsage.busy}>
          <Breakdown usage={usage} />
        </div>
      )}
    </ResourceView>
  );
}
