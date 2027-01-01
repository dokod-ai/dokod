import { t } from "../i18n";
import { handOverPaymentReturn, returnedFromDesktop, type PaymentReturn } from "../shared/paymentReturn";
import { finishBootLoader } from "./bootLoader";

/**
 * Ends the tab a payment page returned to: the page that opened it takes the result from here and this tab closes.
 * False when no page is left to take it, so this tab opens the Workbench and shows the result itself. The desktop app
 * cannot be reached from its system browser; it asks commerce when the user is back.
 */
export async function endPaymentTab(payment: PaymentReturn, search: string, copyReady: Promise<unknown>): Promise<boolean> {
  if (!returnedFromDesktop(search) && !(await handOverPaymentReturn(payment))) return false;
  window.close();
  // A browser may keep a tab that was not opened by a script.
  await copyReady;
  const text = document.createElement("p");
  text.className = "dokod-payment-tab";
  text.textContent = t(payment.outcome === "success" ? "common.payment.done" : "common.payment.back");
  document.getElementById("root")?.replaceChildren(text);
  finishBootLoader({ immediate: true });
  return true;
}
