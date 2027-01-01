import { useId } from "react";
import { CreditsIcon } from "@dokod/ui-system/icons/system-icons";
import { useDokodI18n } from "../../../../i18n";
import type { PlanTier } from "../../domain/plans";
import { PlanSparkle } from "./PlanArt";
import { count } from "./planText";

const glints = [
  [13, 63, 12], [21, 22, 17], [31, 72, 8], [68, 21, 9],
  [83, 51, 20], [72, 78, 11], [92, 23, 7], [6, 34, 6],
] as const;

export function ReceiptArt({ tier }: { tier?: string }) {
  const clip = useId();
  return (
    <div className="ac-receipt-art" aria-hidden="true">
      {glints.map(([x, y, width], i) => (
        <span
          key={x}
          className="ac-receipt-glint"
          style={{ left: x + "%", top: y + "%", width, animationDelay: i * 46 + "ms" }}
        >
          <PlanSparkle />
        </span>
      ))}
      {!tier && <span className="ac-deposit"><CreditsIcon size={41} /><CreditsIcon size={30} /><CreditsIcon size={19} /></span>}
      <svg className="ac-receipt-cat" viewBox="0 0 440 408" aria-hidden="true" strokeWidth="8.4">
        <clipPath id={clip}>
          <path d="M0 0H440V310H404A184 67 0 0 1 36 310H0Z" />
        </clipPath>
        <ellipse cx="220" cy="310" rx="201" ry="81" className="ac-receipt-rim" />
        <ellipse cx="220" cy="310" rx="184" ry="65" className="ac-receipt-hole" stroke="none" />
        <g clipPath={`url(#${clip})`}>
          <g className="ac-receipt-head">
            <path d="M86 263Q86 237 101 201L129 98Q137 75 153 96L178 135Q185 149 195 147Q222 146 252 152Q268 157 280 148L320 107Q337 94 340 126L343 188C344 219 356 235 355 268Q354 320 297 359L293 385H148L144 355Q88 318 86 263Z" />
            <path className="ac-receipt-eyes" d="M140 292C149 261 176 263 184 294M251 304C263 272 287 272 296 301" fill="none" strokeWidth="17" strokeLinecap="round" />
          </g>
        </g>
        <g transform="translate(124 358)">
          <rect x="-28" y="-25" width="56" height="53" rx="26" />
          <path d="M-10 7v14M10 7v14" strokeWidth="4" strokeLinecap="round" className="ac-receipt-toes" />
        </g>
        <g transform="translate(316 358)">
          <rect x="-28" y="-25" width="56" height="53" rx="26" />
          <path d="M-10 7v14M10 7v14" strokeWidth="4" strokeLinecap="round" className="ac-receipt-toes" />
        </g>
      </svg>
      {!tier && <span className="ac-receipt-wallet"><CreditsIcon size={27} /></span>}
    </div>
  );
}

export function PlanReceipt({ tier, trialMinutes }: { tier: PlanTier; trialMinutes?: number }) {
  const { t } = useDokodI18n();
  const trial = trialMinutes !== undefined;
  const disk = (trial && tier.paidTrialDiskTotalGib) || tier.diskTotalGib;
  return (
    <div className="ac-unlocked">
      <div>
        <b>{count(trialMinutes ?? tier.monthlyMinutes)}</b>
        {t(trial ? "accountCenter.order.trialMinutes" : "accountCenter.compare.minutes")}
      </div>
      {tier.maxRunning > 0 && <div><b>{t("accountCenter.order.computers", { n: count(tier.maxRunning) })}</b>{t("accountCenter.order.running")}</div>}
      {disk > 0 && <div><b>{count(disk)} GB</b>{t("accountCenter.order.disk")}</div>}
    </div>
  );
}
