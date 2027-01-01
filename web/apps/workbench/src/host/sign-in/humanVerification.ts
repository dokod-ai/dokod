const TURNSTILE_SCRIPT_URL =
  "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
const TENCENT_CAPTCHA_SCRIPT_URL = "https://turing.captcha.qcloud.com/TJCaptcha.js";

export interface TurnstileRenderOptions {
  readonly sitekey: string;
  readonly action: string;
  readonly size: "flexible" | "normal" | "compact";
  readonly appearance: "always" | "execute" | "interaction-only";
  readonly theme: "light" | "dark" | "auto";
  readonly language: string;
  readonly retry: "auto" | "never";
  readonly "refresh-expired": "auto" | "manual" | "never";
  readonly "refresh-timeout": "auto" | "manual" | "never";
  readonly callback: (token: string) => void;
  readonly "expired-callback": () => void;
  readonly "timeout-callback": () => void;
  readonly "before-interactive-callback"?: () => void;
  readonly "error-callback": (code?: string) => void;
}

export interface TurnstileApi {
  render(container: HTMLElement, options: TurnstileRenderOptions): string;
  reset(widgetId?: string): void;
  remove(widgetId?: string): void;
}

interface TencentCaptchaResult {
  readonly ret: number;
  readonly ticket?: string;
  readonly randstr?: string;
  readonly errorCode?: number;
}

interface TencentCaptchaInstance {
  show(): void;
  destroy?(): void;
}

type TencentCaptchaCtor = new (
  appId: string,
  callback: (result: TencentCaptchaResult) => void,
  options?: { userLanguage?: string; needFeedBack?: boolean },
) => TencentCaptchaInstance;

declare global {
  interface Window {
    turnstile?: TurnstileApi;
    TencentCaptcha?: TencentCaptchaCtor;
  }
}

let turnstilePromise: Promise<TurnstileApi> | null = null;
let tencentPromise: Promise<TencentCaptchaCtor> | null = null;

export function loadTurnstileScript(): Promise<TurnstileApi> {
  if (typeof window === "undefined") {
    return Promise.reject(new Error("Turnstile requires a browser environment"));
  }
  if (window.turnstile) return Promise.resolve(window.turnstile);
  if (turnstilePromise) return turnstilePromise;

  turnstilePromise = new Promise<TurnstileApi>((resolve, reject) => {
    const script = document.createElement("script");
    let settled = false;
    const cleanup = () => {
      settled = true;
      window.clearTimeout(timer);
      script.onload = null;
      script.onerror = null;
      turnstilePromise = null;
    };
    const fail = (reason: string) => {
      if (settled) return;
      cleanup();
      script.remove();
      reject(new Error(reason));
    };
    const timer = window.setTimeout(() => fail("turnstile_script_timeout"), 15_000);
    script.src = TURNSTILE_SCRIPT_URL;
    script.async = true;
    script.defer = true;
    script.onerror = () => fail("turnstile_script_load_error");
    script.onload = () => {
      if (settled) return;
      if (!window.turnstile) {
        fail("turnstile_api_missing");
        return;
      }
      const api = window.turnstile;
      cleanup();
      resolve(api);
    };
    document.head.appendChild(script);
  });

  return turnstilePromise;
}

export function loadTencentCaptchaScript(): Promise<TencentCaptchaCtor> {
  if (typeof window === "undefined") {
    return Promise.reject(new Error("TencentCaptcha requires a browser environment"));
  }
  if (window.TencentCaptcha) return Promise.resolve(window.TencentCaptcha);
  if (tencentPromise) return tencentPromise;

  tencentPromise = new Promise<TencentCaptchaCtor>((resolve, reject) => {
    const script = document.createElement("script");
    let settled = false;
    const cleanup = () => {
      settled = true;
      window.clearTimeout(timer);
      script.onload = null;
      script.onerror = null;
      tencentPromise = null;
    };
    const fail = (reason: string) => {
      if (settled) return;
      cleanup();
      script.remove();
      reject(new Error(reason));
    };
    const timer = window.setTimeout(() => fail("tencent_script_timeout"), 10_000);
    script.src = TENCENT_CAPTCHA_SCRIPT_URL;
    script.async = true;
    script.onerror = () => fail("tencent_script_load_error");
    script.onload = () => {
      if (settled) return;
      if (!window.TencentCaptcha) {
        fail("tencent_api_missing");
        return;
      }
      const ctor = window.TencentCaptcha;
      cleanup();
      resolve(ctor);
    };
    document.head.appendChild(script);
  });

  return tencentPromise;
}

export async function runTencentCaptcha(
  appId: string,
  language: string,
): Promise<{ readonly ticket: string; readonly randstr: string } | null> {
  const Ctor = await loadTencentCaptchaScript();
  return new Promise((resolve, reject) => {
    let done = false;
    const instance = new Ctor(
      appId,
      (res) => {
        if (done) return;
        done = true;
        if (res.ret === 2) {
          resolve(null);
          return;
        }
        if (res.ret === 0 && !res.errorCode && res.ticket && res.randstr) {
          resolve({ ticket: res.ticket, randstr: res.randstr });
          return;
        }
        reject(new Error("tencent_captcha_failed"));
      },
      { userLanguage: language.startsWith("zh") ? "zh-cn" : "en", needFeedBack: false },
    );
    instance.show();
  });
}
