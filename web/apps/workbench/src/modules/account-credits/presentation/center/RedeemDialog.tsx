import { useState } from "react";
import { Input } from "@dokod/ui-system/components/input";
import { preventImeSubmit } from "@dokod/ui-system/utils";
import { useDokodI18n } from "../../../../i18n";
import { dateText } from "../../domain/center";
import { DetailDialog, useCenter, useCenterState } from "./Common";
import { displayDate } from "./format";
import { tierName } from "./planText";

/** Takes a membership code, shows what it gives, and redeems it once confirmed. */
export function RedeemDialog() {
  const { t } = useDokodI18n();
  const session = useCenter();
  const flow = useCenterState().codeRedeem;
  const [code, setCode] = useState("");
  if (!flow) return null;
  const offer = "offer" in flow ? flow.offer : undefined;
  const name = offer ? tierName(undefined, offer.tier_key, t) || offer.plan_name : "";
  const done = flow.phase === "done";
  const checking = flow.phase === "checking";
  return (
    <DetailDialog
      title={
        done
          ? t("accountCenter.order.planReady", { name })
          : offer
            ? t("accountCenter.redeemCode.title", { name, count: offer.months })
            : t("accountCenter.redeemCode.action")
      }
      note={
        done
          ? t("accountCenter.redeemCode.doneNote", { date: displayDate(dateText(offer?.expires_at)) })
          : t(offer ? "accountCenter.redeemCode.confirmNote" : "accountCenter.redeemCode.note")
      }
      busy={flow.phase === "redeeming"}
      done={done}
      disabled={checking || (!offer && !code.trim())}
      error={flow.error && t(flow.error)}
      onClose={() => {
        setCode("");
        session.closeRedeem();
      }}
      confirm={t(offer ? "accountCenter.redeemCode.confirm" : checking ? "accountCenter.working" : "accountCenter.redeemCode.next")}
      onConfirm={done ? undefined : () => void (offer ? session.redeemCode() : session.checkCode(code))}
    >
      {!offer && (
        <form
          onKeyDown={preventImeSubmit}
          onSubmit={event => {
            event.preventDefault();
            void session.checkCode(code);
          }}
        >
          <label>
            {t("accountCenter.redeemCode.label")}
            <Input
              autoCapitalize="characters"
              autoComplete="off"
              spellCheck={false}
              maxLength={64}
              placeholder="XXXX-XXXX-XXXX"
              readOnly={checking}
              value={code}
              onChange={event => {
                setCode(event.currentTarget.value);
                if (flow.phase === "enter" && flow.error) {
                  session.clearCodeError();
                }
              }}
              aria-invalid={!!flow.error}
            />
          </label>
        </form>
      )}
    </DetailDialog>
  );
}
