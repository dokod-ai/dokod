import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import { useSnapshot } from "valtio";
import { Button } from "@dokod/ui-system/components/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@dokod/ui-system/components/dialog";
import { Input } from "@dokod/ui-system/components/input";
import { QuickTooltip } from "@dokod/ui-system/components/tooltip";
import {
  ActivitySpinnerIcon,
  AppleBrandIcon,
  ArrowLeftIcon,
  CheckIcon,
  GitHubBrandIcon,
  GoogleBrandIcon,
  RefreshIcon,
  WarningLinedIcon,
} from "@dokod/ui-system/icons";
import { isImeKeyboardEvent } from "@dokod/ui-system/utils";
import type { DokodApplication } from "../../app/runtime";
import { useDokodI18n } from "../../i18n";
import { WorkbenchError } from "../../shared/WorkbenchError";
import { DialogBackButton } from "../../shared/DialogBackButton";
import { DokodWordmark } from "../../shared/DokodWordmark";
import { createWebDokodClient } from "../../shared/dokodClient";
import { desktopKeepsPageSignIn, isDesktopShell } from "../../shared/desktopShell";
import { legalHref } from "../../shared/legalLinks";
import { markPendingSignInReveal } from "../../shared/signedOutAssistantDraft";
import { signalTelemetry } from "../../shared/telemetry/signals";
import { useDocumentDarkTheme } from "../../shared/useDocumentDarkTheme";
import { webAccountAppId, websiteUrl } from "../../shared/webConfig";
import {
  AUTH_POPUP_HANDSHAKE_TIMEOUT_MS,
  buildAuthPopupStartUrl,
  canUseOAuthPopup,
  createAuthPopupSessionId,
  isAppleSignInUnavailable,
  isPopupClosedSafe,
  openOAuthPopupWindow,
  watchAuthPopupEvents,
} from "./oauthPopupBridge";
import {
  AccountAuthError,
  canUseSameOriginOAuth,
  createAccountAuthClient,
  isLoginChannel,
  prepareOAuthAuthorization,
  type HumanVerificationProof,
  type LoginChannel,
  type LoginMethodsResponse,
  type OAuthProvider,
} from "@dokod/sdk/account-login";
import {
  loadTurnstileScript,
  runTencentCaptcha,
  type TurnstileApi,
} from "./humanVerification";
import "./signInModal.css";

const EMAIL_RE = /^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$/;
const OTP_LENGTH = 6;
const DEFAULT_COOLDOWN_SECONDS = 60;
const LAST_LOGIN_CHANNEL_KEY = "dokod.last-login-channel";

function readLastLoginChannel(): LoginChannel | null {
  try {
    const raw = window.localStorage.getItem(LAST_LOGIN_CHANNEL_KEY);
    return isLoginChannel(raw) ? raw : null;
  } catch {
    return null;
  }
}

function writeLastLoginChannel(channel: LoginChannel): void {
  try {
    window.localStorage.setItem(LAST_LOGIN_CHANNEL_KEY, channel);
  } catch {
    // Ignore storage restrictions.
  }
}

/** A chosen provider, or an email code that was sent. Only this page knows of it: sign-in may go on elsewhere. */
function reportSignInStarted(method: LoginChannel): void {
  signalTelemetry("event", { name: "dokod.web.sign_in_started", properties: { method } });
}

function EcosystemMonochromeMarks() {
  return (
    <div className="dokod-signin-eco-icons" aria-hidden="true">
      {/* Claude Code */}
      <QuickTooltip label="Claude Code">
        <span className="dokod-signin-eco-icon">
          <svg viewBox="0 0 24 24">
            <path
              fill="currentColor"
              d="M9.424 13.326a.215.215 0 0 0 .11-.193.225.225 0 0 0-.216-.225l-7.673-.314a1.64 1.64 0 0 1-.205-.026l-.059-.013a1.48 1.48 0 0 1-.627-.398l-.172-.227a.47.47 0 0 1-.076-.3.48.48 0 0 1 .171-.268l.113-.076a.93.93 0 0 1 .448-.119l8.292.622a.083.083 0 0 0 .106-.07.084.084 0 0 0-.04-.12L2.915 7.012a1.94 1.94 0 0 1-.299-.28l-.007-.008a1.9 1.9 0 0 1-.268-.615l-.028-.177a1.15 1.15 0 0 1 .235-.784 1.17 1.17 0 0 1 .805-.305l.207.022c.246.027.48.12.676.27l5.028 3.823a.125.125 0 0 0 .188-.016.124.124 0 0 0 .019-.166L6.256 3.21a4.75 4.75 0 0 1-.289-.724l-.07-.311a1.52 1.52 0 0 1 .26-1.092l.235-.318a.76.76 0 0 1 .316-.227.78.78 0 0 1 .403.005l.4.14c.485.17.88.531 1.094.999l3.448 7.53a.097.097 0 0 0 .185-.031l.61-6.714c.02-.206.07-.408.148-.6l.126-.306c.076-.182.204-.338.369-.446l.111-.073a.79.79 0 0 1 .735-.051.82.82 0 0 1 .291.247l.066.095c.18.258.25.577.195.887l-1.112 6.228a.127.127 0 0 0 .215.112l.196-.196 3.949-4.774c.066-.08.14-.153.222-.218l.095-.074a1.29 1.29 0 0 1 .698-.242c.375 0 .726.186.935.498l.053.079c.216.321.279.722.17 1.094l-.068.233a2.62 2.62 0 0 1-.27.554l-3.616 5.023a.09.09 0 0 0 .088.154l.123-.012 5.644-1.088a1.48 1.48 0 0 1 .665.083l.266.124a.58.58 0 0 1 .268.33.59.59 0 0 1-.024.291l-.06.151a1.15 1.15 0 0 1-.705.6l-6.892 1.573a.053.053 0 0 0-.022.064l.006.008a.053.053 0 0 0 .036.018l6.011.357a2.48 2.48 0 0 1 1.006.336l.113.074c.124.082.232.185.32.304l.193.26a.59.59 0 0 1 .093.385.59.59 0 0 1-.271.371l-.446.227a1.52 1.52 0 0 1-1.028.122l-5.955-1.429a.15.15 0 0 0-.036-.004h-.084a.073.073 0 0 0-.05.125l5.19 4.824c.112.104.19.24.222.388l.024.105a.58.58 0 0 1-.082.404l-.048.068a.49.49 0 0 1-.356.154.5.5 0 0 1-.182-.08l-4.679-3.783a.09.09 0 0 0-.148.07v.035c0 .024.007.049.021.07l2.391 3.58c.174.26.284.559.319.87l.046.411a.62.62 0 0 1-.05.292.63.63 0 0 1-.304.272l-.148.051a1.26 1.26 0 0 1-.465.037h-.006a1.15 1.15 0 0 1-.618-.41l-3.5-5.379a.083.083 0 0 0-.193.047l-.618 6.66a1.26 1.26 0 0 1-.192.454 1.2 1.2 0 0 1-.33.234l-.04.015a1.1 1.1 0 0 1-.862-.123 1.07 1.07 0 0 1-.28-.358l-.048-.112a1.7 1.7 0 0 1-.086-.806l1.34-6.746a.046.046 0 0 0-.042-.045l-.059.008a.085.085 0 0 0-.069.039l-5.003 6.335a.97.97 0 0 1-.246.183.86.86 0 0 1-.488-.025l-.037-.02a.88.88 0 0 1-.366-.676.9.9 0 0 1 .115-.317l.287-.423 4.544-5.736a.096.096 0 0 0 .024-.075l-.003-.069a.045.045 0 0 0-.065-.033l-5.782 3.754a2.14 2.14 0 0 1-.652.24l-.418.054a.63.63 0 0 1-.544-.176.64.64 0 0 1-.21-.543l.013-.165a.74.74 0 0 1 .177-.397.76.76 0 0 1 .14-.112l6.173-3.68Z"
            />
          </svg>
        </span>
      </QuickTooltip>
      {/* Codex */}
      <QuickTooltip label="Codex">
        <span className="dokod-signin-eco-icon">
          <svg viewBox="0 0 10 10">
            <path
              fill="currentColor"
              fillRule="evenodd"
              clipRule="evenodd"
              d="M3.805 3.579V2.645c0-.079.03-.138.098-.177l1.878-1.082c.256-.147.56-.216.875-.216 1.18 0 1.927.914 1.927 1.887 0 .07 0 .148-.01.227l-1.947-1.14a.333.333 0 0 0-.354 0L3.805 3.579Zm4.385 3.637V4.985c0-.138-.06-.236-.178-.305L5.545 3.245l.806-.462a.184.184 0 0 1 .197 0l1.877 1.081c.541.314.905.983.905 1.632 0 .747-.442 1.436-1.14 1.721v-.001ZM3.225 5.25l-.806-.471c-.07-.04-.099-.099-.099-.177V2.438c0-1.052.806-1.848 1.898-1.848.413 0 .796.138 1.12.383L3.402 2.094c-.118.069-.177.167-.177.305V5.25Zm1.735 1.003L3.805 5.604V4.228l1.155-.65 1.155.65v1.376l-1.155.649Zm.742 2.988c-.413 0-.796-.137-1.12-.383l1.936-1.12c.118-.07.177-.168.177-.305V4.581l.816.472c.07.04.098.099.098.177v2.163c0 1.052-.815 1.848-1.907 1.848ZM3.372 7.05 1.494 5.968C.954 5.653.59 4.985.59 4.336c-.001-.369.108-.73.312-1.036a2.01 2.01 0 0 1 .838-.685v2.242c0 .137.06.236.177.305l2.458 1.425-.806.462a.184.184 0 0 1-.197 0Zm-.108 1.612c-1.111 0-1.927-.835-1.927-1.868 0-.078.01-.157.02-.236l1.936 1.12c.119.07.236.07.354 0l2.468-1.425v.934c0 .079-.029.138-.098.177L4.14 8.445c-.256.148-.561.216-.875.216Zm2.438 1.17a2.47 2.47 0 0 0 2.409-1.966C9.212 7.58 9.92 6.547 9.92 5.496c0-.689-.295-1.357-.826-1.839.05-.206.079-.413.079-.619C9.173 1.632 8.032.58 6.715.58c-.265 0-.52.04-.777.128A2.47 2.47 0 0 0 4.218 0 2.47 2.47 0 0 0 1.81 1.966C.708 2.251 0 3.284 0 4.336c0 .688.295 1.357.826 1.838-.05.207-.079.414-.079.62 0 1.406 1.14 2.458 2.458 2.458.265 0 .52-.04.777-.128A2.47 2.47 0 0 0 5.702 9.832Z"
            />
          </svg>
        </span>
      </QuickTooltip>
      {/* Antigravity */}
      <QuickTooltip label="Antigravity">
        <span className="dokod-signin-eco-icon">
          <svg viewBox="19.67 20 140 140">
            <path
              fill="currentColor"
              d="M144.248 149.062C151.748 154.688 162.998 150.938 152.685 140.625C121.748 110.625 128.31 28.125 89.873 28.125C51.435 28.125 57.998 110.625 27.06 140.625C15.81 151.875 27.998 154.688 35.498 149.062C64.56 129.375 62.685 94.688 89.873 94.688C117.06 94.688 115.185 129.375 144.248 149.062Z"
            />
          </svg>
        </span>
      </QuickTooltip>
      {/* Grok */}
      <QuickTooltip label="Grok">
        <span className="dokod-signin-eco-icon">
          <svg viewBox="0 0 24 24">
            <path
              fill="currentColor"
              fillRule="evenodd"
              d="M9.27 15.29l7.978-5.897c.391-.29.95-.177 1.137.272.98 2.369.542 5.215-1.41 7.169-1.951 1.954-4.667 2.382-7.149 1.406l-2.711 1.257c3.889 2.661 8.611 2.003 11.562-.953 2.341-2.344 3.066-5.539 2.388-8.42l.006.007c-.983-4.232.242-5.924 2.75-9.383.06-.082.12-.164.179-.248l-3.301 3.305v-.01L9.267 15.292M7.623 16.723c-2.792-2.67-2.31-6.801.071-9.184 1.761-1.763 4.647-2.483 7.166-1.425l2.705-1.25a7.808 7.808 0 0 0-1.829-1A8.975 8.975 0 0 0 5.984 5.83c-2.533 2.536-3.33 6.436-1.962 9.764 1.022 2.487-.653 4.246-2.34 6.022-.599.63-1.199 1.259-1.682 1.925l7.62-6.815"
            />
          </svg>
        </span>
      </QuickTooltip>
      {/* GitHub */}
      <QuickTooltip label="GitHub">
        <span className="dokod-signin-eco-icon">
          <svg viewBox="0 0 16 16">
            <path
              fill="currentColor"
              d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0 0 16 8c0-4.42-3.58-8-8-8Z"
            />
          </svg>
        </span>
      </QuickTooltip>
      {/* Notion */}
      <QuickTooltip label="Notion">
        <span className="dokod-signin-eco-icon">
          <svg viewBox="0 0 24 24">
            <path
              fill="currentColor"
              d="M4.459 4.208c.746.606 1.026.56 2.428.466l13.215-.793c.28 0 .047-.28-.046-.326L17.86 1.968c-.42-.326-.981-.7-2.055-.607L3.01 2.295c-.466.046-.56.28-.374.466zm.793 3.08v13.904c0 .747.373 1.027 1.214.98l14.523-.84c.841-.046.935-.56.935-1.167V6.354c0-.606-.233-.933-.748-.887l-15.177.887c-.56.047-.747.327-.747.933zm14.337.745c.093.42 0 .84-.42.888l-.7.14v10.264c-.608.327-1.168.514-1.635.514-.748 0-.935-.234-1.495-.933l-4.577-7.186v6.952L12.21 19s0 .84-1.168.84l-3.222.186c-.093-.186 0-.653.327-.746l.84-.233V9.854L7.822 9.76c-.094-.42.14-1.026.793-1.073l3.456-.233 4.764 7.279v-6.44l-1.215-.139c-.093-.514.28-.887.747-.933zM1.936 1.035l13.31-.98c1.634-.14 2.055-.047 3.082.7l4.249 2.986c.7.513.934.653.934 1.213v16.378c0 1.026-.373 1.634-1.68 1.726l-15.458.934c-.98.047-1.448-.093-1.962-.747l-3.129-4.06c-.56-.747-.793-1.306-.793-1.96V2.667c0-.839.374-1.54 1.447-1.632z"
            />
          </svg>
        </span>
      </QuickTooltip>
      {/* Gmail */}
      <QuickTooltip label="Gmail">
        <span className="dokod-signin-eco-icon">
          <svg viewBox="0 0 24 24">
            <path
              fill="currentColor"
              d="M4 5a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h2.2v-7.4L12 16l5.8-4.4V19H20a2 2 0 0 0 2-2V7a2 2 0 0 0-3.2-1.6L12 10.5 5.2 5.4A2 2 0 0 0 4 5Z"
            />
          </svg>
        </span>
      </QuickTooltip>
      {/* Telegram */}
      <QuickTooltip label="Telegram">
        <span className="dokod-signin-eco-icon">
          <svg viewBox="4.2 5.2 14.8 14.8">
            <path
              fill="currentColor"
              d="M16.906 7.224c.1-.002.321.023.465.14a.506.506 0 0 1 .171.325c.016.093.036.306.02.472-.18 1.898-.962 6.502-1.36 8.627-.168.9-.499 1.201-.82 1.23-.696.065-1.225-.46-1.9-.902-1.056-.693-1.653-1.124-2.678-1.8-1.185-.78-.417-1.21.258-1.91.177-.184 3.247-2.977 3.307-3.23.007-.032.014-.15-.056-.212s-.174-.041-.249-.024c-.106.024-1.793 1.14-5.061 3.345-.48.33-.913.49-1.302.48-.428-.008-1.252-.241-1.865-.44-.752-.245-1.349-.374-1.297-.789.027-.216.325-.437.893-.663 3.498-1.524 5.83-2.529 6.998-3.014 3.332-1.386 4.025-1.627 4.476-1.635z"
            />
          </svg>
        </span>
      </QuickTooltip>
    </div>
  );
}

export interface SignInModalProps {
  readonly application: DokodApplication;
  readonly open: boolean;
  readonly hasPendingDraft?: boolean;
  readonly onBeforeSignIn?: () => void;
  readonly onOpenChange: (open: boolean) => void;
}

export function SignInModal({
  application,
  open,
  hasPendingDraft = false,
  onBeforeSignIn,
  onOpenChange,
}: SignInModalProps) {
  const { t, locale } = useDokodI18n();
  const isDark = useDocumentDarkTheme();
  const appState = useSnapshot(application.store);
  const desktopShell = isDesktopShell();
  const authClient = useMemo(() => createAccountAuthClient(webAccountAppId()), []);

  const [methodsState, setMethodsState] = useState<LoginMethodsResponse | null>(null);
  const [methodsUnavailable, setMethodsUnavailable] = useState(false);
  const [step, setStep] = useState<"entry" | "otp">("entry");
  const [email, setEmail] = useState("");
  const [verifiedEmail, setVerifiedEmail] = useState("");
  const [otp, setOtp] = useState<string[]>(() => Array(OTP_LENGTH).fill(""));
  const [busy, setBusy] = useState<null | OAuthProvider | "email-send" | "email-verify">(null);
  const [popupWaitingProvider, setPopupWaitingProvider] = useState<OAuthProvider | null>(null);
  const [formError, setFormError] = useState("");
  const [formErrorTarget, setFormErrorTarget] = useState<"oauth" | "email" | "request" | null>(null);
  const [otpResent, setOtpResent] = useState(false);
  const [cooldownSeconds, setCooldownSeconds] = useState(0);
  const [lastUsed, setLastUsed] = useState<LoginChannel | null>(() => readLastLoginChannel());

  // Human verification state (Cloudflare Turnstile / Tencent Captcha with Turnstile fallback)
  const [useTurnstileFallback, setUseTurnstileFallback] = useState(false);
  const [turnstileToken, setTurnstileToken] = useState("");
  const [turnstileStatus, setTurnstileStatus] = useState<"idle" | "loading" | "ready" | "error">(
    "idle",
  );
  const [turnstileRevision, setTurnstileRevision] = useState(0);

  const turnstileMountRef = useRef<HTMLDivElement>(null);
  const turnstileApiRef = useRef<TurnstileApi | null>(null);
  const turnstileWidgetIdRef = useRef<string | null>(null);
  const otpInputsRef = useRef<Array<HTMLInputElement | null>>([]);
  const activeRequestRef = useRef<AbortController | null>(null);
  const popupSessionRef = useRef<{
    readonly provider: OAuthProvider;
    readonly popup: Window | null;
    readonly stop: () => void;
  } | null>(null);

  const stopPopupSession = useCallback((options?: { readonly closeWindow?: boolean }) => {
    const active = popupSessionRef.current;
    if (!active) return;
    popupSessionRef.current = null;
    active.stop();
    if (options?.closeWindow && active.popup && !isPopupClosedSafe(active.popup)) {
      try {
        active.popup.close();
      } catch {
        // Ignore cross-origin close errors.
      }
    }
    setPopupWaitingProvider(null);
  }, []);

  const validEmail = EMAIL_RE.test(email.trim());
  const oauthProviders: readonly OAuthProvider[] = methodsState?.oauthProviders ?? [
    "google",
    "github",
    "apple",
  ];
  const emailLoginAvailable = methodsState?.emailLoginAvailable ?? true;
  const activeCaptchaMode: "tencent" | "turnstile" | "none" = useMemo(() => {
    if (!methodsState) return "none";
    if (methodsState.tencentCaptchaAppId && !useTurnstileFallback) return "tencent";
    if (methodsState.turnstileSiteKey) return "turnstile";
    return "none";
  }, [methodsState, useTurnstileFallback]);

  const showTurnstileWidget =
    open && step === "entry" && validEmail && activeCaptchaMode === "turnstile";

  // Reset transient request controllers on close
  useEffect(() => {
    if (!open) {
      activeRequestRef.current?.abort();
      activeRequestRef.current = null;
      stopPopupSession();
      setBusy(null);
      return;
    }
    setLastUsed(readLastLoginChannel());
    setFormError("");
    setFormErrorTarget(null);
    const controller = new AbortController();
    setMethodsUnavailable(false);
    void authClient
      .fetchLoginMethods(controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) {
          setMethodsState(result);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setMethodsUnavailable(true);
        }
      });
    return () => controller.abort();
  }, [open, authClient, stopPopupSession]);

  useEffect(() => () => stopPopupSession(), [stopPopupSession]);

  // Countdown timer for OTP resend
  useEffect(() => {
    if (cooldownSeconds <= 0) return;
    const timer = window.setInterval(() => {
      setCooldownSeconds((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [cooldownSeconds]);

  // Mount & manage Cloudflare Turnstile widget when email is valid and Turnstile is active
  useEffect(() => {
    const siteKey = methodsState?.turnstileSiteKey;
    if (!showTurnstileWidget || !siteKey) {
      setTurnstileToken("");
      setTurnstileStatus("idle");
      return;
    }

    let cancelled = false;
    setTurnstileStatus("loading");
    setTurnstileToken("");

    void loadTurnstileScript()
      .then((api) => {
        if (cancelled) return;
        const container = turnstileMountRef.current;
        if (!container) return;
        turnstileApiRef.current = api;
        const widgetId = api.render(container, {
          sitekey: siteKey,
          action: "login_code_send",
          size: "flexible",
          appearance: "always",
          theme: isDark ? "dark" : "light",
          language: locale.toLowerCase().startsWith("zh") ? "zh-cn" : "en",
          retry: "never",
          "refresh-expired": "auto",
          "refresh-timeout": "auto",
          callback: (token) => {
            if (cancelled) return;
            setTurnstileToken(token);
            setTurnstileStatus("ready");
            setFormError("");
          },
          "expired-callback": () => {
            if (cancelled) return;
            setTurnstileToken("");
            setTurnstileStatus("loading");
          },
          "timeout-callback": () => {
            if (cancelled) return;
            setTurnstileToken("");
            setTurnstileStatus("error");
          },
          "error-callback": () => {
            if (cancelled) return;
            setTurnstileToken("");
            setTurnstileStatus("error");
          },
        });
        turnstileWidgetIdRef.current = widgetId;
      })
      .catch(() => {
        if (!cancelled) {
          setTurnstileToken("");
          setTurnstileStatus("error");
        }
      });

    return () => {
      cancelled = true;
      if (turnstileApiRef.current && turnstileWidgetIdRef.current) {
        try {
          turnstileApiRef.current.remove(turnstileWidgetIdRef.current);
        } catch {
          // Ignore cleanup errors.
        }
        turnstileWidgetIdRef.current = null;
      }
    };
  }, [showTurnstileWidget, methodsState?.turnstileSiteKey, isDark, locale, turnstileRevision]);

  const mapAuthError = useCallback(
    (error: unknown, fallbackKey: string): string => {
      if (error instanceof AccountAuthError) {
        switch (error.reason) {
          case "ACC_EMAIL_AUTH_CODE_COOLDOWN_ACTIVE":
            return t("common.signInModal.errorCooldown");
          case "ACC_EMAIL_AUTH_CODE_ATTEMPTS_EXHAUSTED":
            return t("common.signInModal.errorCodeExhausted");
          case "TURNSTILE_REQUIRED":
          case "TURNSTILE_FAILED":
          case "TURNSTILE_UNAVAILABLE":
            return t("common.signInModal.errorVerification");
          default:
            if (error.status === 400 || error.status === 401) {
              return step === "otp"
                ? t("common.signInModal.otpInvalid")
                : t(fallbackKey);
            }
            return t(fallbackKey);
        }
      }
      return t(fallbackKey);
    },
    [step, t],
  );

  const startSamePageOAuth = useCallback(
    async (provider: OAuthProvider) => {
      activeRequestRef.current?.abort();
      const controller = new AbortController();
      activeRequestRef.current = controller;
      setBusy(provider);
      try {
        const config = await authClient.fetchOAuthProviderConfig(provider, controller.signal);
        if (controller.signal.aborted) return;
        const prepared = await prepareOAuthAuthorization(
          config,
          window.location.href,
          window.location.origin,
        );
        if (controller.signal.aborted) return;
        window.sessionStorage.setItem(prepared.storageKey, JSON.stringify(prepared.record));
        writeLastLoginChannel(provider);
        setLastUsed(provider);
        onBeforeSignIn?.();
        markPendingSignInReveal();
        window.location.assign(prepared.authorizeUrl);
        // The desktop app opens the provider in the system browser and this page stays.
        if (desktopShell) setBusy(null);
      } catch (error) {
        if (controller.signal.aborted) return;
        if (error instanceof AccountAuthError && isAppleSignInUnavailable(provider, error.reason)) {
          setBusy(null);
          setFormError(t("common.signInModal.errorAppleUnavailable"));
          setFormErrorTarget("oauth");
          return;
        }
        if (error instanceof AccountAuthError && error.reason === "OAUTH_UNAVAILABLE") {
          setBusy(null);
          onBeforeSignIn?.();
          application.startLogin();
          return;
        }
        setBusy(null);
        setFormError(mapAuthError(error, "common.signInModal.errorOAuthFailed"));
        setFormErrorTarget("oauth");
      }
    },
    [application, authClient, desktopShell, mapAuthError, onBeforeSignIn, t],
  );

  // Older desktop apps take the login entry over and sign in by themselves.
  const startDesktopEmailSignIn = () => {
    reportSignInStarted("email");
    writeLastLoginChannel("email");
    onBeforeSignIn?.();
    application.startLogin();
  };

  const handleOAuthClick = useCallback(
    async (provider: OAuthProvider) => {
      if (busy || appState.signingIn || appState.signingOut) return;
      reportSignInStarted(provider);
      setFormError("");
      setFormErrorTarget(null);

      // Cross-origin login deployments (e.g. app.example.com -> example.com/auth/login)
      // must use the registered Account OAuth callback origin to avoid redirect_uri_mismatch.
      const sameOrigin = canUseSameOriginOAuth(appState.loginUrl, window.location.origin);
      if (!sameOrigin || methodsUnavailable) {
        writeLastLoginChannel(provider);
        setLastUsed(provider);
        onBeforeSignIn?.();
        application.startLogin();
        return;
      }

      const usePopup = canUseOAuthPopup({
        loginUrl: appState.loginUrl,
        currentOrigin: window.location.origin,
        desktopShell,
        viewportWidth: window.innerWidth,
        hasCoarsePointer:
          typeof window.matchMedia === "function"
            ? window.matchMedia("(pointer: coarse)").matches
            : false,
      });

      if (!usePopup) {
        await startSamePageOAuth(provider);
        return;
      }

      const sessionId = createAuthPopupSessionId();
      const startUrl = buildAuthPopupStartUrl(window.location.origin, provider, sessionId);
      onBeforeSignIn?.();

      // Layer 1 (0ms synchronous): open inside the click gesture; if blocked, fall back immediately.
      const popup = openOAuthPopupWindow(startUrl);
      if (!popup) {
        await startSamePageOAuth(provider);
        return;
      }

      writeLastLoginChannel(provider);
      setLastUsed(provider);
      setBusy(provider);
      setPopupWaitingProvider(provider);

      let active = true;
      let handshakeConfirmed = false;
      let probeController: AbortController | null = null;
      let handshakeTimer: number | null = null;
      let closedPollTimer: number | null = null;
      let stopWatchingEvents: () => void = () => {};

      const cleanupListeners = () => {
        if (!active) return;
        active = false;
        stopWatchingEvents();
        if (handshakeTimer !== null) {
          window.clearTimeout(handshakeTimer);
          handshakeTimer = null;
        }
        if (closedPollTimer !== null) {
          window.clearInterval(closedPollTimer);
          closedPollTimer = null;
        }
        window.removeEventListener("focus", onWindowReturn);
        document.removeEventListener("visibilitychange", onVisibilityReturn);
        probeController?.abort();
        probeController = null;
      };

      const finishSignedIn = () => {
        if (!active) return;
        stopPopupSession();
        setBusy(null);
        markPendingSignInReveal();
        onOpenChange(false);
        void application.refresh();
      };

      const probeAccountSession = (options?: { readonly onUnauthenticated?: () => void }) => {
        if (!active || probeController) return;
        const controller = new AbortController();
        probeController = controller;
        void createWebDokodClient()
          .account.get(controller.signal)
          .then(
            () => {
              if (!active || controller.signal.aborted) return;
              probeController = null;
              finishSignedIn();
            },
            () => {
              if (probeController === controller) {
                probeController = null;
              }
              if (!active || controller.signal.aborted) return;
              options?.onUnauthenticated?.();
            },
          );
      };

      const onWindowReturn = () => {
        if (!active || !handshakeConfirmed) return;
        probeAccountSession();
      };

      const onVisibilityReturn = () => {
        if (!active || !handshakeConfirmed || document.visibilityState !== "visible") return;
        probeAccountSession();
      };

      stopWatchingEvents = watchAuthPopupEvents(sessionId, {
        onOpened: () => {
          if (!active) return;
          handshakeConfirmed = true;
          if (handshakeTimer !== null) {
            window.clearTimeout(handshakeTimer);
            handshakeTimer = null;
          }
        },
        onCompleted: () => {
          finishSignedIn();
        },
        onFailed: (reason) => {
          if (!active) return;
          stopPopupSession();
          setBusy(null);
          if (isAppleSignInUnavailable(provider, reason)) {
            setFormError(t("common.signInModal.errorAppleUnavailable"));
            setFormErrorTarget("oauth");
            return;
          }
          if (reason === "OAUTH_UNAVAILABLE") {
            onBeforeSignIn?.();
            application.startLogin();
            return;
          }
          setFormError(t("common.signInModal.errorOAuthFailed"));
          setFormErrorTarget("oauth");
        },
      });

      // Layer 2 (handshake timeout): detects spoof-window extensions or silent popup failures.
      handshakeTimer = window.setTimeout(() => {
        handshakeTimer = null;
        if (!active || handshakeConfirmed) return;
        if (isPopupClosedSafe(popup)) {
          stopPopupSession();
          setBusy(null);
          return;
        }
        stopPopupSession({ closeWindow: true });
        void startSamePageOAuth(provider);
      }, AUTH_POPUP_HANDSHAKE_TIMEOUT_MS);

      closedPollTimer = window.setInterval(() => {
        if (!active) return;
        // A probe already in flight cannot end the wait when it fails, so ask again after it.
        if (!isPopupClosedSafe(popup) || probeController) return;
        if (closedPollTimer !== null) {
          window.clearInterval(closedPollTimer);
          closedPollTimer = null;
        }
        probeAccountSession({
          onUnauthenticated: () => {
            if (!active) return;
            stopPopupSession();
            setBusy(null);
          },
        });
      }, 500);

      window.addEventListener("focus", onWindowReturn);
      document.addEventListener("visibilitychange", onVisibilityReturn);

      popupSessionRef.current = {
        provider,
        popup,
        stop: cleanupListeners,
      };
    },
    [
      application,
      appState.loginUrl,
      appState.signingIn,
      appState.signingOut,
      busy,
      methodsUnavailable,
      onBeforeSignIn,
      onOpenChange,
      startSamePageOAuth,
      stopPopupSession,
      t,
    ],
  );

  const handlePopupFallbackSamePage = useCallback(() => {
    const provider = popupSessionRef.current?.provider ?? popupWaitingProvider;
    stopPopupSession({ closeWindow: true });
    if (!provider) return;
    void startSamePageOAuth(provider);
  }, [popupWaitingProvider, startSamePageOAuth, stopPopupSession]);

  const sendCodeForEmail = useCallback(
    async (targetEmail: string, isResend: boolean) => {
      if (busy || appState.signingIn || appState.signingOut) return;
      const normalized = targetEmail.trim();
      if (!EMAIL_RE.test(normalized)) {
        setFormError(t("common.signInModal.emailInvalid"));
        setFormErrorTarget("email");
        return;
      }

      if (methodsUnavailable) {
        onBeforeSignIn?.();
        application.startLogin();
        return;
      }

      setFormError("");
      setFormErrorTarget(null);
      activeRequestRef.current?.abort();
      const controller = new AbortController();
      activeRequestRef.current = controller;
      setBusy("email-send");

      try {
        let proof: HumanVerificationProof = { kind: "none" };
        if (activeCaptchaMode === "tencent" && methodsState?.tencentCaptchaAppId) {
          try {
            const ticketResult = await runTencentCaptcha(
              methodsState.tencentCaptchaAppId,
              locale,
            );
            if (controller.signal.aborted) return;
            if (!ticketResult) {
              setBusy(null);
              return;
            }
            proof = {
              kind: "tencent",
              ticket: ticketResult.ticket,
              randstr: ticketResult.randstr,
            };
          } catch {
            if (methodsState.turnstileSiteKey) {
              setUseTurnstileFallback(true);
              setBusy(null);
              setFormError(t("common.signInModal.errorVerification"));
              setFormErrorTarget("request");
              return;
            }
            throw new AccountAuthError("Verification unavailable", 503, "TURNSTILE_UNAVAILABLE");
          }
        } else if (activeCaptchaMode === "turnstile") {
          if (!turnstileToken) {
            setBusy(null);
            setFormError(t("common.signInModal.errorVerification"));
            setFormErrorTarget("request");
            return;
          }
          proof = { kind: "turnstile", token: turnstileToken };
        }

        await authClient.sendEmailVerificationCode(normalized, proof, controller.signal);
        if (controller.signal.aborted) return;
        if (!isResend) reportSignInStarted("email");

        setVerifiedEmail(normalized);
        setStep("otp");
        setOtp(Array(OTP_LENGTH).fill(""));
        setOtpResent(isResend);
        setCooldownSeconds(DEFAULT_COOLDOWN_SECONDS);
        setTurnstileToken("");
        setBusy(null);
        window.requestAnimationFrame(() => {
          otpInputsRef.current[0]?.focus();
        });
      } catch (error) {
        if (controller.signal.aborted) return;
        setBusy(null);
        if (
          error instanceof AccountAuthError &&
          error.reason === "TENCENT_CAPTCHA_UNAVAILABLE" &&
          methodsState?.turnstileSiteKey &&
          !useTurnstileFallback
        ) {
          setUseTurnstileFallback(true);
          setFormError(t("common.signInModal.errorVerification"));
          setFormErrorTarget("request");
          return;
        }
        if (
          error instanceof AccountAuthError &&
          error.reason === "ACC_EMAIL_AUTH_CODE_COOLDOWN_ACTIVE"
        ) {
          setCooldownSeconds(error.retryAfterSeconds ?? DEFAULT_COOLDOWN_SECONDS);
        }
        if (activeCaptchaMode === "turnstile") {
          setTurnstileToken("");
          setTurnstileRevision((prev) => prev + 1);
        }
        setFormError(mapAuthError(error, "common.signInModal.errorSendFailed"));
        setFormErrorTarget("request");
      }
    },
    [
      activeCaptchaMode,
      application,
      appState.signingIn,
      appState.signingOut,
      authClient,
      busy,
      locale,
      mapAuthError,
      methodsState,
      methodsUnavailable,
      onBeforeSignIn,
      t,
      turnstileToken,
      useTurnstileFallback,
    ],
  );

  const handleEmailSubmit = useCallback(
    (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      void sendCodeForEmail(email, false);
    },
    [email, sendCodeForEmail],
  );

  const submitOtpCode = useCallback(
    async (digits: readonly string[]) => {
      if (busy || appState.signingIn || appState.signingOut) return;
      const code = digits.join("");
      if (code.length !== OTP_LENGTH || !/^\d{6}$/.test(code)) {
        setFormError(t("common.signInModal.otpInvalid"));
        return;
      }
      setFormError("");
      activeRequestRef.current?.abort();
      const controller = new AbortController();
      activeRequestRef.current = controller;
      setBusy("email-verify");
      try {
        await authClient.verifyEmailCodeForWebSession(verifiedEmail, code, controller.signal);
        if (controller.signal.aborted) return;
        writeLastLoginChannel("email");
        setLastUsed("email");
        onBeforeSignIn?.();
        setBusy(null);
        onOpenChange(false);
        await application.refresh();
        // After the refresh, so it belongs to the account. Providers return through the login site, which reports theirs.
        signalTelemetry("event", { name: "dokod.web.signed_in", properties: { method: "email" } });
      } catch (error) {
        if (controller.signal.aborted) return;
        setBusy(null);
        const message = mapAuthError(error, "common.signInModal.otpInvalid");
        setFormError(message);
        setFormErrorTarget(message === t("common.signInModal.otpInvalid") ? null : "request");
      }
    },
    [
      application,
      appState.signingIn,
      appState.signingOut,
      authClient,
      busy,
      mapAuthError,
      onBeforeSignIn,
      onOpenChange,
      t,
      verifiedEmail,
    ],
  );

  const handleOtpSubmit = useCallback(
    (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      void submitOtpCode(otp);
    },
    [otp, submitOtpCode],
  );

  const handleOtpChange = useCallback(
    (index: number, rawValue: string) => {
      const digits = rawValue.replace(/\D/g, "");
      if (digits.length > 1) {
        const next = [...otp];
        for (let i = 0; i < OTP_LENGTH - index && i < digits.length; i += 1) {
          next[index + i] = digits[i]!;
        }
        setOtp(next);
        setFormError("");
        const focusIdx = Math.min(OTP_LENGTH - 1, index + digits.length);
        otpInputsRef.current[focusIdx]?.focus();
        if (next.every((d) => /^\d$/.test(d))) {
          void submitOtpCode(next);
        }
        return;
      }
      const next = [...otp];
      next[index] = digits.slice(-1);
      setOtp(next);
      setFormError("");
      if (next[index] && index < OTP_LENGTH - 1) {
        otpInputsRef.current[index + 1]?.focus();
      }
      if (next.every((d) => /^\d$/.test(d))) {
        void submitOtpCode(next);
      }
    },
    [otp, submitOtpCode],
  );

  const handleOtpKeyDown = useCallback(
    (index: number, event: KeyboardEvent<HTMLInputElement>) => {
      if (isImeKeyboardEvent(event)) return;
      if (event.key === "Backspace" && !otp[index] && index > 0) {
        const next = [...otp];
        next[index - 1] = "";
        setOtp(next);
        otpInputsRef.current[index - 1]?.focus();
      } else if (event.key === "ArrowLeft" && index > 0) {
        otpInputsRef.current[index - 1]?.focus();
      } else if (event.key === "ArrowRight" && index < OTP_LENGTH - 1) {
        otpInputsRef.current[index + 1]?.focus();
      }
    },
    [otp],
  );

  const handleOtpPaste = useCallback(
    (event: ClipboardEvent<HTMLInputElement>) => {
      const pasted = event.clipboardData.getData("text").replace(/\D/g, "").slice(0, OTP_LENGTH);
      if (!pasted) return;
      event.preventDefault();
      const next = Array.from({ length: OTP_LENGTH }, (_, idx) => pasted[idx] ?? "");
      setOtp(next);
      setFormError("");
      const focusIdx = Math.min(OTP_LENGTH - 1, pasted.length);
      otpInputsRef.current[focusIdx]?.focus();
      if (next.every((d) => /^\d$/.test(d))) {
        void submitOtpCode(next);
      }
    },
    [submitOtpCode],
  );

  const handleBackToEntry = useCallback(() => {
    activeRequestRef.current?.abort();
    setBusy(null);
    setStep("entry");
    setFormError("");
    setFormErrorTarget(null);
    setOtpResent(false);
    setOtp(Array(OTP_LENGTH).fill(""));
  }, []);

  const authBusy = busy !== null || appState.signingIn || appState.signingOut;
  const otpComplete = otp.every((d) => /^\d$/.test(d));
  const canSubmitEmail =
    validEmail &&
    !authBusy &&
    (activeCaptchaMode !== "turnstile" || Boolean(turnstileToken));

  const termsHref = legalHref(locale, "terms");
  const privacyHref = legalHref(locale, "privacy");
  const appLevelError = appState.error && appState.phase === "error" ? appState.error : "";
  const oauthError = formErrorTarget === "oauth" ? formError : "";
  const emailError = formErrorTarget === "email" ? formError : "";
  const requestError = formErrorTarget === "request" ? formError : formErrorTarget ? "" : appLevelError;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        closeLabel={t("common.actions.close")}
        closeButtonClassName="dokod-signin-dialog-close"
        className="dokod-signin-dialog sm:max-w-[748px]"
        data-testid="sign-in-required-dialog"
      >
        <section className="dokod-signin-panel">
          <a
            className="dokod-signin-wordmark"
            href={websiteUrl()}
            target="_blank"
            rel="noopener noreferrer"
            data-open-external
            aria-label={t("common.account.website")}
          >
            <DokodWordmark dotClassName="dokod-signin-wordmark-dot" />
          </a>
          <div className="dokod-signin-step">
            {step === "entry" ? (
              <>
                <div className="dokod-signin-head">
                  <DialogTitle className="dokod-signin-title">
                    {t("common.signInModal.welcomeTitle")}
                  </DialogTitle>
                  {hasPendingDraft ? (
                    <DialogDescription className="dokod-signin-subtitle">
                      {t("common.signInModal.pendingDraftSubtitle")}
                    </DialogDescription>
                  ) : null}
                </div>

                {oauthProviders.length > 0 ? (
                  <div className="dokod-signin-oauth-stack">
                    {oauthProviders.map((provider) => {
                      const isProviderBusy = busy === provider;
                      const label =
                        provider === "google"
                          ? t("common.signInModal.continueWithGoogle")
                          : provider === "github"
                            ? t("common.signInModal.continueWithGitHub")
                            : t("common.signInModal.continueWithApple");
                      return (
                        <Button
                          key={provider}
                          type="button"
                          variant="outline"
                          disabled={authBusy || (!appState.loginUrl && methodsUnavailable)}
                          className="dokod-signin-oauth-btn"
                          onClick={() => void handleOAuthClick(provider)}
                        >
                          <span className="dokod-signin-oauth-inner">
                            <span className="dokod-signin-oauth-icon" aria-hidden="true">
                              {isProviderBusy ? (
                                <ActivitySpinnerIcon size={16} />
                              ) : provider === "google" ? (
                                <GoogleBrandIcon size={18} />
                              ) : provider === "github" ? (
                                <GitHubBrandIcon size={18} />
                              ) : (
                                <AppleBrandIcon size={18} />
                              )}
                            </span>
                            <span className="dokod-signin-oauth-label">
                              {isProviderBusy ? t("common.signInModal.signingIn") : label}
                            </span>
                          </span>
                          {lastUsed === provider && !isProviderBusy ? (
                            <span className="dokod-signin-last-used">
                              {t("common.signInModal.lastUsed")}
                            </span>
                          ) : null}
                        </Button>
                      );
                    })}
                  </div>
                ) : null}

                {oauthProviders.length > 0 ? (
                  <div
                    className="dokod-signin-reveal"
                    data-open={oauthError || popupWaitingProvider ? "true" : "false"}
                  >
                    <div className="dokod-signin-reveal-inner">
                      {oauthError ? (
                        <WorkbenchError layout="compact" message={oauthError} />
                      ) : popupWaitingProvider ? (
                        <p className="dokod-signin-popup-hint" role="status" aria-live="polite">
                          <span>{t("common.signInModal.popupWaitingHint")}</span>
                          <Button
                            type="button"
                            variant="link"
                            size="xs"
                            className="dokod-signin-popup-fallback"
                            onClick={handlePopupFallbackSamePage}
                          >
                            {t("common.signInModal.popupFallbackSamePage")}
                          </Button>
                        </p>
                      ) : null}
                    </div>
                  </div>
                ) : null}

                {emailLoginAvailable ? (
                  <>
                    {oauthProviders.length > 0 ? (
                      <div className="dokod-signin-divider" aria-hidden="true">
                        {t("common.signInModal.dividerOr")}
                      </div>
                    ) : null}

                    {desktopShell && !desktopKeepsPageSignIn() ? (
                      <div className="dokod-signin-form">
                        <Button
                          type="button"
                          disabled={authBusy}
                          className="dokod-signin-primary-btn"
                          onClick={startDesktopEmailSignIn}
                        >
                          {t("common.signInModal.continueWithEmail")}
                        </Button>
                      </div>
                    ) : (
                      <form className="dokod-signin-form" onSubmit={handleEmailSubmit} noValidate>
                        <Input
                          type="email"
                          name="email"
                          autoComplete="email"
                          spellCheck={false}
                          disabled={authBusy}
                          value={email}
                          placeholder={t("common.signInModal.emailPlaceholder")}
                          aria-label={t("common.signInModal.emailPlaceholder")}
                          aria-invalid={emailError ? true : undefined}
                          className="dokod-signin-email-input"
                          onChange={(event) => {
                            setEmail(event.currentTarget.value);
                            if (formError) {
                              setFormError("");
                              setFormErrorTarget(null);
                            }
                          }}
                        />

                        <div
                          className="dokod-signin-reveal"
                          data-open={emailError || requestError ? "true" : "false"}
                        >
                          <div className="dokod-signin-reveal-inner">
                            {emailError ? (
                              <p className="dokod-signin-error" role="alert">
                                <WarningLinedIcon size={14} aria-hidden="true" />
                                <span>{t(emailError)}</span>
                              </p>
                            ) : requestError ? (
                              <WorkbenchError layout="compact" message={requestError} />
                            ) : null}
                          </div>
                        </div>

                        <div
                          className="dokod-signin-reveal"
                          data-open={showTurnstileWidget ? "true" : "false"}
                        >
                          <div className="dokod-signin-reveal-inner">
                            <div
                              className="dokod-signin-turnstile-wrap"
                              data-verified={turnstileStatus === "ready" ? "true" : "false"}
                            >
                              <div
                                className="dokod-signin-turnstile-status"
                                role="status"
                                aria-live="polite"
                              >
                                <span className="dokod-signin-turnstile-left">
                                  {turnstileStatus === "ready" ? (
                                    <CheckIcon size={14} aria-hidden="true" />
                                  ) : turnstileStatus === "error" ? (
                                    <WarningLinedIcon size={14} aria-hidden="true" />
                                  ) : (
                                    <ActivitySpinnerIcon size={14} aria-hidden="true" />
                                  )}
                                  <span>
                                    {turnstileStatus === "ready"
                                      ? t("common.signInModal.turnstilePassed")
                                      : turnstileStatus === "error"
                                        ? t("common.signInModal.turnstileFailed")
                                        : t("common.signInModal.turnstileChecking")}
                                  </span>
                                </span>
                                {turnstileStatus === "error" ? (
                                  <Button
                                    type="button"
                                    size="xs"
                                    variant="ghost"
                                    onClick={() => setTurnstileRevision((prev) => prev + 1)}
                                  >
                                    {t("common.actions.retry")}
                                  </Button>
                                ) : (
                                  <span className="dokod-signin-turnstile-brand">Turnstile</span>
                                )}
                              </div>
                              <div
                                ref={turnstileMountRef}
                                className="dokod-signin-turnstile-mount"
                              />
                            </div>
                          </div>
                        </div>

                        <Button
                          type="submit"
                          disabled={!canSubmitEmail}
                          className="dokod-signin-primary-btn"
                        >
                          {busy === "email-send" ? (
                            <>
                              <ActivitySpinnerIcon size={15} aria-hidden="true" />
                              <span>{t("common.signInModal.sendingCode")}</span>
                            </>
                          ) : (
                            <span>{t("common.signInModal.continueWithEmail")}</span>
                          )}
                        </Button>
                      </form>
                    )}
                  </>
                ) : null}

                {!appState.loginUrl || appState.phase === "error" ? (
                  <div className="dokod-signin-fallback-row">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={authBusy}
                      onClick={() => void application.refresh()}
                    >
                      <RefreshIcon size={14} aria-hidden="true" />
                      <span>{t("common.account.reload")}</span>
                    </Button>
                  </div>
                ) : null}
              </>
            ) : (
              <>
                <div className="dokod-signin-otp-top">
                  <DialogBackButton
                    variant="ghost"
                    size="sm"
                    disabled={authBusy}
                    className="dokod-signin-back-btn"
                    onBack={handleBackToEntry}
                  >
                    <ArrowLeftIcon size={15} aria-hidden="true" />
                    <span>{t("common.signInModal.back")}</span>
                  </DialogBackButton>
                </div>

                <DialogTitle className="dokod-signin-title">
                  {t("common.signInModal.otpTitle")}
                </DialogTitle>
                <DialogDescription className="dokod-signin-subtitle">
                  {t("common.signInModal.otpSubtitle")}
                </DialogDescription>
                <div className="dokod-signin-otp-chip">{verifiedEmail}</div>

                <form className="dokod-signin-form" onSubmit={handleOtpSubmit} noValidate>
                  <div className="dokod-signin-otp-cells">
                    {otp.map((digit, index) => (
                      <Input
                        key={index}
                        ref={(el) => {
                          otpInputsRef.current[index] = el;
                        }}
                        variant="otp"
                        type="text"
                        inputMode="numeric"
                        pattern="[0-9]*"
                        autoComplete={index === 0 ? "one-time-code" : "off"}
                        maxLength={OTP_LENGTH}
                        disabled={authBusy}
                        value={digit}
                        aria-label={t("common.signInModal.otpDigitAria", {
                          index: String(index + 1),
                        })}
                        aria-invalid={formError && formErrorTarget !== "request" ? true : undefined}
                        className="dokod-signin-otp-cell"
                        onChange={(event) => handleOtpChange(index, event.currentTarget.value)}
                        onKeyDown={(event) => handleOtpKeyDown(index, event)}
                        onPaste={handleOtpPaste}
                      />
                    ))}
                  </div>

                  <div
                    className="dokod-signin-reveal"
                    data-open={formError ? "true" : "false"}
                  >
                    <div className="dokod-signin-reveal-inner">
                      {formError && formErrorTarget === "request" ? (
                        <WorkbenchError layout="compact" message={formError} />
                      ) : formError ? (
                        <p className="dokod-signin-error" role="alert">
                          <WarningLinedIcon size={14} aria-hidden="true" />
                          <span>{t(formError)}</span>
                        </p>
                      ) : null}
                    </div>
                  </div>

                  <div className="dokod-signin-otp-meta">
                    <span className={otpResent ? "dokod-signin-otp-resent" : undefined}>
                      {otpResent
                        ? t("common.signInModal.otpResent")
                        : t("common.signInModal.otpResendPrompt")}
                    </span>
                    <Button
                      type="button"
                      variant="ghost"
                      size="xs"
                      disabled={cooldownSeconds > 0 || authBusy}
                      className="dokod-signin-resend-btn"
                      onClick={() => void sendCodeForEmail(verifiedEmail, true)}
                    >
                      {cooldownSeconds > 0
                        ? t("common.signInModal.otpResendWait", {
                            seconds: String(cooldownSeconds),
                          })
                        : t("common.signInModal.otpResendNow")}
                    </Button>
                  </div>

                  <Button
                    type="submit"
                    disabled={!otpComplete || authBusy}
                    className="dokod-signin-primary-btn"
                  >
                    {busy === "email-verify" ? (
                      <>
                        <ActivitySpinnerIcon size={15} aria-hidden="true" />
                        <span>{t("common.signInModal.signingIn")}</span>
                      </>
                    ) : (
                      <span>{t("common.signInModal.otpVerifySubmit")}</span>
                    )}
                  </Button>
                </form>
              </>
            )}

            <footer className="dokod-signin-footer">
              <p className="dokod-signin-legal">
                {t("common.signInModal.legalPrefix")}
                <a href={termsHref} target="_blank" rel="noopener noreferrer">
                  {t("common.signInModal.terms")}
                </a>
                {t("common.signInModal.legalAnd")}
                <a href={privacyHref} target="_blank" rel="noopener noreferrer">
                  {t("common.signInModal.privacy")}
                </a>
              </p>
            </footer>
          </div>
        </section>

        <aside className="dokod-signin-art" data-dark={isDark} aria-hidden="true">
          <p className="dokod-signin-caption">
            {t("common.signInModal.heroLead")}
            <strong>Super Agent</strong>
          </p>
          <div className="dokod-signin-shelf">
            <span>{t("common.signInModal.nativelyPowers")}</span>
            <EcosystemMonochromeMarks />
          </div>
        </aside>
      </DialogContent>
    </Dialog>
  );
}
