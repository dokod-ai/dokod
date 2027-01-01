/**
 * A payment page that came back to dokod. It is a reason to ask commerce about the order, never proof of payment.
 * `orderNo` is absent when the billing portal came back.
 */
export type PaymentReturn = {
  readonly orderNo?: string;
  readonly outcome?: "success" | "cancel";
  /** What the order was for. */
  readonly sku?: string;
};

const CHANNEL = "dokod-payment-return";
/** Marks the address payment pages started in the desktop app return to: they come back in the system browser. */
const DESKTOP_PARAM = "paymentFrom";
/** How long a returned tab waits for the page that opened it. */
const ANSWER_MS = 600;

/** The page payment pages return to. */
export const PAYMENT_RETURN_PATH = "/computers";

export function paymentReturnPage(origin: string, desktop: boolean): URL {
  const url = new URL(PAYMENT_RETURN_PATH, origin);
  if (desktop) url.searchParams.set(DESKTOP_PARAM, "desktop");
  return url;
}

export function parsePaymentReturn(search: string): PaymentReturn | null {
  const params = new URLSearchParams(search);
  if (params.get("billingPortalReturn") === "1") return {};
  const outcome = params.get("checkout");
  if (outcome !== "success" && outcome !== "cancel") return null;
  const id = (value: string | null) => (value && /^[a-zA-Z0-9._+-]{1,128}$/.test(value) ? value : undefined);
  return { orderNo: id(params.get("orderNo")), outcome, sku: id(params.get("skuCode")) };
}

/** Whether the page that opened this payment is the desktop app, which this browser cannot reach. */
export const returnedFromDesktop = (search: string) => new URLSearchParams(search).get(DESKTOP_PARAM) === "desktop";

type Message = { readonly id: string; readonly payment?: PaymentReturn };

/** Tells the page that opened the payment; false when no page answers. */
export function handOverPaymentReturn(payment: PaymentReturn): Promise<boolean> {
  return new Promise(resolve => {
    const channel = new BroadcastChannel(CHANNEL);
    const id = crypto.randomUUID();
    const finish = (answered: boolean) => {
      clearTimeout(timer);
      channel.close();
      resolve(answered);
    };
    const timer = setTimeout(() => finish(false), ANSWER_MS);
    channel.onmessage = ({ data }: MessageEvent<Message>) => {
      if (data.id === id && !data.payment) finish(true);
    };
    channel.postMessage({ id, payment } satisfies Message);
  });
}

/** Hears returned tabs until `signal` aborts; `handle` answers whether this page opened that payment. */
export function answerPaymentReturns(handle: (payment: PaymentReturn) => boolean, signal: AbortSignal): void {
  const channel = new BroadcastChannel(CHANNEL);
  channel.onmessage = ({ data }: MessageEvent<Message>) => {
    if (data.payment && handle(data.payment)) channel.postMessage({ id: data.id } satisfies Message);
  };
  signal.addEventListener("abort", () => channel.close(), { once: true });
}
