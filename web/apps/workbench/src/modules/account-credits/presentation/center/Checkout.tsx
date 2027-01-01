import { preloadPlanUpgrade } from "../../../../shared/planUpgrade";
import { useDokodI18n } from "../../../../i18n";
import { hours, money, points, specText, topupValidity } from "./format";
import { useRef, useState, type KeyboardEvent } from "react";
import { flushSync } from "react-dom";
import { Button } from "@dokod/ui-system/components/button";
import { Card } from "@dokod/ui-system/components/card";
import { Input } from "@dokod/ui-system/components/input";
import { RadioIndicator } from "@dokod/ui-system/components/radio-indicator";
import type { CatalogProduct } from "@dokod/sdk/account-center";
import {
  checkoutBlocked,
  convertedCredits,
  topupAmount,
} from "../../domain/center";
import { defaultSize } from "../../domain/credits";
import { minutesPerCredit, planTier } from "../../domain/plans";
import { memberTier } from "../tierBilling";
import { Details, Feedback, ResourceView, useCenter, useCenterState } from "./Common";
import { SizeTable } from "./SizeTable";
import { AccountHelp } from "./AccountHelp";

/** Free accounts are never charged credits, so once plans are on sale the page leads there instead of selling some. */
export function TopUp({ onUsage, onPlans }: { onUsage(): void; onPlans(): void }) {
  return (
    <div className="ac-stack ac-topup-stack">
      <ResourceView id="member">
        {member => {
          const available = Number(member.available_credits);
          const topUp = (
            <ResourceView id="topup" height={300}>
              {product => <TopUpOptions product={product} available={available} tier={memberTier(member)} onUsage={onUsage} />}
            </ResourceView>
          );
          return member.is_vip ? topUp : (
            <ResourceView id="plans" height={300}>
              {catalog =>
                catalog.length > 0 ? (
                  <>
                    <Feedback />
                    <UpgradeFirst available={available} onUsage={onUsage} onPlans={onPlans} />
                  </>
                ) : topUp
              }
            </ResourceView>
          );
        }}
      </ResourceView>
      <AccountHelp on="credits" />
    </div>
  );
}

function Remaining({ balance, disabled, onUsage }: { balance: number; disabled?: boolean; onUsage(): void }) {
  const { t } = useDokodI18n();
  return (
    <div className="ac-remaining">
      <div>
        {t("common.credits.availableLabel")} <strong>{points(balance)}</strong>
      </div>
      <Button variant="link" size="xs" disabled={disabled} onClick={onUsage}>
        {t("accountCenter.viewUsage")}
      </Button>
    </div>
  );
}

function UpgradeFirst({ available, onUsage, onPlans }: { available: number; onUsage(): void; onPlans(): void }) {
  const { t } = useDokodI18n();
  const state = useCenterState();
  return (
    <section className="ac-topup">
      <Remaining balance={state.wallet.data?.balance ?? available} onUsage={onUsage} />
      <Card padding="none" className="ac-plan-notice">
        <span>{t("accountCenter.topupFree")}</span>
        <Button size="sm" onPointerEnter={() => preloadPlanUpgrade()} onFocus={() => preloadPlanUpgrade()} onClick={onPlans}>
          {t("accountCenter.seePlans")}
        </Button>
      </Card>
    </section>
  );
}

function TopUpOptions({
  product,
  available,
  tier,
  onUsage,
}: {
  product: CatalogProduct;
  available: number;
  tier?: string;
  onUsage(): void;
}) {
  const { t, locale } = useDokodI18n();
  const session = useCenter(),
    state = useCenterState();
  const balance = state.wallet.data?.balance ?? available;
  const presets = [...new Set(product.presets)]
    .filter(c => topupAmount(product, String(c / 100)).amount === c)
    .sort((a, b) => a - b);
  const amounts: (number | "custom")[] = [...presets, "custom"];
  const [selection, setSelection] = useState<number | "custom">(presets.includes(1000) ? 1000 : amounts[0]);
  const [input, setInput] = useState("");
  const field = useRef<HTMLInputElement>(null);
  const custom = topupAmount(product, input);
  const amount = selection === "custom" ? custom.amount : selection;
  const credits = convertedCredits(product, amount ?? 0);
  const expiry = topupValidity(t, product);
  const plans = state.plans.data?.length ? state.tiers.data : undefined;
  const size = plans && defaultSize(plans);
  const perCredit = plans ? minutesPerCredit(plans, product.credits_per_major_unit ?? 0) : 0;
  // What is being paid for stays as it was when the payment page was asked for.
  const busy = !!state.busyAction;
  const select = (next: number | "custom") => {
    session.clearError();
    setSelection(next);
  };
  const selectByArrow = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
    if (!step || busy) return;
    event.preventDefault();
    const radios = event.currentTarget.querySelectorAll<HTMLElement>('[role="radio"]');
    const index = (amounts.indexOf(selection) + step + amounts.length) % amounts.length;
    // The custom field takes the focus as it appears; the arrows keep it on the amounts.
    flushSync(() => select(amounts[index]!));
    radios[index]?.focus();
  };
  return (
    <section className="ac-topup">
      <Remaining balance={balance} disabled={busy} onUsage={onUsage} />
      <Card className="ac-amount-card">
        <div className="ac-order-heading">
          <h3>{t("accountCenter.chooseAmount")}</h3>
          <p>
            {t("accountCenter.conversion", { n: product.credits_per_major_unit, validity: expiry })}
          </p>
        </div>
        <div className="ac-options" role="radiogroup" aria-label={t("accountCenter.chooseAmount")} onKeyDown={selectByArrow}>
          {amounts.map(n => {
            const selected = selection === n;
            return (
              <Button
                key={n}
                variant="outline"
                role="radio"
                aria-checked={selected}
                tabIndex={selected ? 0 : -1}
                disabled={busy}
                onClick={() => {
                  select(n);
                  if (n === "custom" && selected) field.current?.focus();
                }}
              >
                <span>
                  <b>{n === "custom" ? t("accountCenter.custom") : money(n)}</b>
                  <small>
                    {n === "custom"
                      ? t("accountCenter.enter")
                      : "+" + points(convertedCredits(product, n)) + " " + t("accountCenter.credits")}
                  </small>
                </span>
                <RadioIndicator checked={selected} />
              </Button>
            );
          })}
        </div>
        {selection === "custom" && (
          <div className="ac-custom">
            <label htmlFor="dokod-topup-value">{t("accountCenter.amountUsd")}</label>
            <Input
              ref={field}
              id="dokod-topup-value"
              inputMode="numeric"
              autoFocus={presets.length > 0}
              autoComplete="off"
              value={input}
              disabled={busy}
              onChange={event => {
                session.clearError();
                setInput(event.currentTarget.value);
              }}
              placeholder={product.min_amount! / 100 + "–" + product.max_amount! / 100}
              aria-describedby="dokod-topup-hint"
              aria-invalid={!!input && !amount}
            />
            <small id="dokod-topup-hint" aria-live="polite">
              {custom.invalidFormat
                ? t("accountCenter.integer")
                : t("accountCenter.amountHint", {
                    min: money(product.min_amount!),
                    max: money(product.max_amount!),
                    step: money(product.amount_step!),
                  })}
            </small>
          </div>
        )}

      </Card>
      <Card className="ac-review-card">
        <h3>{t("accountCenter.topupSummary")}</h3>
        <div aria-live="polite">
          {amount ? (
            <>
              <Details rows={[
                [t("accountCenter.added"), "+" + points(credits) + " " + t("accountCenter.credits")],
                [t("accountCenter.balanceAfter"), points(balance + credits) + " " + t("accountCenter.credits")],
                [t("accountCenter.expiry"), expiry],
              ]} />
              {size && (
                <p>
                  <b>{t("accountCenter.topupHours", {
                    spec: specText(t, size),
                    hours: hours((credits * perCredit) / size.weight / 60),
                  })}</b>
                  <br />
                  {t("common.credits.help")}
                </p>
              )}
              <div className="ac-order-total">
                {t("accountCenter.once")}
                <strong>{money(amount)}</strong>
              </div>
            </>
          ) : (
            <p>{t(selection !== "custom" || input.trim()
              ? "accountCenter.invalidAmount"
              : locale === "zh-CN" ? "accountCenter.topupEmpty" : "accountCenter.enter")}</p>
          )}
        </div>
        <div className="ac-review-pay">
          <Feedback />
          {/* An order on show is answered in its own dialog before another is placed. */}
          <Button
            size="lg"
            disabled={!amount || !product.can_purchase || checkoutBlocked(state, "topup") || !!state.order?.shown}
            aria-busy={state.busyAction === "checkout"}
            onClick={() => {
              if (amount) void session.checkout({ kind: "topup", product, amount });
            }}
          >
            {!product.can_purchase
              ? t("accountCenter.unavailable")
              : state.busyAction === "checkout"
                ? t("accountCenter.working")
                : t("accountCenter.pay") + (amount ? " " + money(amount) : "")}
          </Button>
          <small>{t("accountCenter.topupNote")}</small>
        </div>
      </Card>
      {plans && (
        <Card className="ac-convert">
          <h3>{t("accountCenter.convertTitle")}</h3>
          <p>
            {t("accountCenter.convertRule", {
              credits: points(product.credits_per_major_unit ?? 0),
              minutes: points(perCredit),
            })}
          </p>
          <SizeTable
            plans={plans}
            columns={amount ? ["credits", "hours"] : ["credits"]}
            minutes={credits * perCredit}
            hoursLabel={amount ? t("accountCenter.hoursForAmount", { amount: money(amount) }) : ""}
            creditsPerUsd={product.credits_per_major_unit}
            maxWeight={planTier(plans, tier ?? "")?.maxWeight}
          />
        </Card>
      )}
    </section>
  );
}
