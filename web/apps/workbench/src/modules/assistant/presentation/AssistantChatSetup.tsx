import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { useSnapshot } from "valtio";
import { MAC_APP_LINK } from "@dokod/sdk";
import { Button } from "@dokod/ui-system/components/button";
import { Spinner } from "@dokod/ui-system/components/spinner";
import {
  CloudRuntimeLinedIcon,
  LocalRuntimeLinedIcon,
} from "@dokod/ui-system/icons/runtime-location-icons";
import {
  ArrowUpRightIcon,
  DownloadIcon,
  FailedLinedIcon,
  InfoLinedIcon,
  SuccessLinedIcon,
} from "@dokod/ui-system/icons/system-icons";
import { formatLocaleNumber, useDokodI18n } from "../../../i18n";
import { AgentTileAvatar } from "../../../shared/chat/agentArtwork";
import { MAC_APP_DOWNLOAD_URL } from "../../../shared/desktopShell";
import type { FreePlanTerms } from "../../account-credits/contract";
import type { AgentAccountService } from "../../agent-management/contract";
import type { LocalMacController } from "../../computer-directory/contract";
import type { ChatSetup, ChatSetupPlace } from "../../computers/contract";
import type { LightTrialTurn } from "../domain/lightTrialConversation";
import type { AssistantChatSetup } from "./useAssistantChatSetup";

type StepState = "todo" | "doing" | "done" | "failed";

function Step({ state, children }: { state: StepState; children: ReactNode }) {
  return (
    <li className="dokod-chat-setup__step" data-state={state}>
      <span className="dokod-chat-setup__step-mark" aria-hidden>
        {state === "doing" ? <Spinner size={13} />
          : state === "done" ? <SuccessLinedIcon size={14} />
            : state === "failed" ? <FailedLinedIcon size={14} />
              : <span className="dokod-chat-setup__step-dot" />}
      </span>
      <span className="dokod-chat-setup__step-text">{children}</span>
    </li>
  );
}

/** Every free-plan number the conversation tells a new user, worded here only. */
function FreePlanNotice({ terms, compact = false }: { terms: FreePlanTerms; compact?: boolean }) {
  const { t } = useDokodI18n();
  return (
    <div className="dokod-chat-setup__terms" data-compact={compact || undefined} data-testid="chat-setup-free-plan">
      {compact ? null : <p className="dokod-chat-setup__terms-lead">{t("assistant.chatSetup.termsLead")}</p>}
      <ul>
        <li>
          {t("assistant.chatSetup.termsTime", {
            days: formatLocaleNumber(terms.days),
            minutes: formatLocaleNumber(terms.minutes),
          })}
        </li>
        <li>{t("assistant.chatSetup.termsDeletion", { days: formatLocaleNumber(terms.idleDeletionDays) })}</li>
      </ul>
    </div>
  );
}

function AgentChoices({ setup, onPick }: { setup: AssistantChatSetup; onPick(agentKey: string): void }) {
  return (
    <div className="dokod-chat-setup__agents" data-testid="chat-setup-agents">
      {setup.agents.map(({ agentKey, label }) => (
        <Button
          key={agentKey}
          type="button"
          variant="outline"
          className="dokod-chat-setup__agent"
          data-testid={`chat-setup-agent-${agentKey}`}
          onClick={() => onPick(agentKey)}
        >
          <AgentTileAvatar agentKey={agentKey} label="" size={22} />
          <span className="dokod-chat-setup__label">{label}</span>
        </Button>
      ))}
    </div>
  );
}

function QuietAction({ onClick, testId, children }: { onClick(): void; testId: string; children: ReactNode }) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="xs"
      className="dokod-chat-setup__quiet"
      data-testid={testId}
      onClick={onClick}
    >
      {children}
    </Button>
  );
}

/** Opens the dokod app on this Mac. A browser does not tell whether anything opened. */
function OpenMacApp({ label }: { label: string }) {
  const { t } = useDokodI18n();
  const [clicked, setClicked] = useState(false);
  return (
    <>
      <Button asChild variant="outline" size="sm">
        <a href={MAC_APP_LINK} data-testid="chat-setup-open-app" onClick={() => setClicked(true)}>
          {label}
        </a>
      </Button>
      {clicked ? (
        <span role="status" className="dokod-chat-setup__note">{t("assistant.chatSetup.macOpenHint")}</span>
      ) : null}
    </>
  );
}

/** The browser cannot tell whether the app is installed, so both ways are offered. */
function MacAppInstall() {
  const { t } = useDokodI18n();
  return (
    <>
      <p className="dokod-chat-setup__text">{t("assistant.chatSetup.macInstall")}</p>
      <div className="dokod-chat-setup__actions">
        <Button asChild size="sm">
          <a href={MAC_APP_DOWNLOAD_URL} target="_blank" rel="noopener noreferrer" data-testid="chat-setup-download">
            <DownloadIcon size={13} aria-hidden />
            {t("assistant.chatSetup.macDownload")}
          </a>
        </Button>
        <OpenMacApp label={t("assistant.chatSetup.macOpenInstalled")} />
      </div>
      <p className="dokod-chat-setup__note">{t("assistant.chatSetup.macSteps")}</p>
      <p className="dokod-chat-setup__note" role="status">
        <Spinner size={12} />
        <span>{t("assistant.chatSetup.macWaiting")}</span>
      </p>
    </>
  );
}

/** In the dokod app: picking the Mac is the request to connect it. */
function ThisMac({ mac }: { mac: LocalMacController }) {
  const { t } = useDokodI18n();
  const { phase, progress } = useSnapshot(mac.store);
  const connected = useRef(false);
  useEffect(() => {
    if (phase !== "standby" || connected.current) return;
    connected.current = true;
    void mac.retry();
  }, [mac, phase]);
  if (phase === "failed" || phase === "readFailed") {
    return (
      <>
        <p role="alert" className="dokod-chat-setup__error">{t(`assistant.chatSetup.macConnect.${phase}`)}</p>
        <div className="dokod-chat-setup__actions">
          <Button type="button" size="sm" onClick={() => void mac.retry()}>{t("assistant.chatSetup.retry")}</Button>
        </div>
      </>
    );
  }
  return (
    <p className="dokod-chat-setup__note" role="status">
      <Spinner size={12} />
      <span className="tabular-nums">
        {t("assistant.chatSetup.macConnecting")}
        {progress === null ? null : ` ${progress}%`}
      </span>
    </p>
  );
}

function MacAgents({ setup, macId }: { setup: AssistantChatSetup; macId: string }) {
  const { t } = useDokodI18n();
  return (
    <>
      <p className="dokod-chat-setup__text">{t("assistant.chatSetup.pickAgentMac")}</p>
      <AgentChoices setup={setup} onPick={(agentKey) => setup.start(agentKey, macId)} />
    </>
  );
}

/** In the dokod app, only this Mac. */
function ThisMacChoice({ setup, localMac }: { setup: AssistantChatSetup; localMac: LocalMacController }) {
  const { computerId } = useSnapshot(localMac.store);
  useLayoutEffect(() => localMac.watch(), [localMac]);
  const mac = setup.macs.find((item) => item.computerId === computerId);
  return mac?.status === "ready"
    ? <MacAgents setup={setup} macId={mac.computerId} />
    : <ThisMac mac={localMac} />;
}

/** In a browser, whichever Mac the account connected. */
function MacChoice({ setup }: { setup: AssistantChatSetup }) {
  const { t } = useDokodI18n();
  const mac = setup.macs.find((item) => item.status === "ready") ?? setup.macs[0];
  const waiting = mac?.status !== "ready";
  const { readComputers } = setup;
  useEffect(() => {
    if (!waiting) return;
    window.addEventListener("focus", readComputers);
    return () => window.removeEventListener("focus", readComputers);
  }, [readComputers, waiting]);
  if (!mac) return <MacAppInstall />;
  if (mac.status === "ready") return <MacAgents setup={setup} macId={mac.computerId} />;
  return (
    <>
      <p className="dokod-chat-setup__text">{t("assistant.chatSetup.macOffline")}</p>
      <div className="dokod-chat-setup__actions">
        <OpenMacApp label={t("assistant.chatSetup.macOpen")} />
      </div>
    </>
  );
}

function PlaceChoice({ setup }: { setup: AssistantChatSetup }) {
  const { t } = useDokodI18n();
  const places = [
    {
      place: "cloud" as const,
      Icon: CloudRuntimeLinedIcon,
      disabled: !setup.cloudAllowed,
      label: t("assistant.chatSetup.placeCloud"),
      note: !setup.cloudAllowed ? "" : setup.freePlan ? t("assistant.chatSetup.placeCloudFree") : t("assistant.chatSetup.placeCloudNote"),
    },
    {
      place: "mac" as const,
      disabled: false,
      Icon: LocalRuntimeLinedIcon,
      label: t("assistant.chatSetup.placeMac"),
      note: t("assistant.chatSetup.placeMacNote"),
    },
  ];
  return (
    <div className="dokod-chat-setup__places" data-testid="chat-setup-places">
      {places.map(({ place, disabled, Icon, label, note }) => (
        <Button
          key={place}
          type="button"
          variant="outline"
          className="dokod-chat-setup__place"
          data-testid={`chat-setup-place-${place}`}
          disabled={disabled}
          onClick={() => setup.choose(place)}
        >
          <Icon aria-hidden size={18} />
          <span className="dokod-chat-setup__place-text">
            <span className="dokod-chat-setup__label">{label}</span>
            {note ? <span className="dokod-chat-setup__note">{note}</span> : null}
          </span>
        </Button>
      ))}
    </div>
  );
}

function CloudAgents({ setup, asked }: { setup: AssistantChatSetup; asked: boolean }) {
  const { t } = useDokodI18n();
  return (
    <>
      <p className="dokod-chat-setup__text">{t("assistant.chatSetup.pickAgentCloud")}</p>
      {asked && setup.freePlan ? <p className="dokod-chat-setup__note">{t("assistant.chatSetup.usesFreeTime")}</p> : null}
      <AgentChoices
        setup={setup}
        onPick={(agentKey) => {
          if (setup.setup?.place !== "cloud") setup.choose("cloud");
          setup.start(agentKey);
        }}
      />
    </>
  );
}

/** Asks which computer to use, then which Agent. Nothing is created or installed before an Agent is clicked. */
function Offer({ setup, turn }: { setup: AssistantChatSetup; turn: LightTrialTurn }) {
  const { t } = useDokodI18n();
  const [taken, setTaken] = useState(false);
  const chosen = setup.setup?.place;
  if (!chosen && !taken && (setup.declined || turn.intentKind !== "task")) {
    return (
      <div className="dokod-chat-setup__row">
        {setup.declined && !turn.offersSetup ? null : (
          <p className="dokod-chat-setup__note">
            {setup.declined
              ? t("assistant.chatSetup.declined")
              : t(setup.offersMac ? "assistant.chatSetup.questionOffer" : "assistant.chatSetup.questionOfferCloud")}
          </p>
        )}
        <Button
          type="button"
          size="xs"
          variant={setup.declined ? "outline" : "default"}
          data-testid="chat-setup-take-up"
          onClick={() => {
            setTaken(true);
            setup.decline(false);
          }}
        >
          {t(setup.offersMac ? "assistant.chatSetup.takeUp" : "assistant.chatSetup.takeUpCloud")}
        </Button>
      </div>
    );
  }
  return (
    <>
      {chosen === "mac"
        ? setup.localMac ? <ThisMacChoice setup={setup} localMac={setup.localMac} /> : <MacChoice setup={setup} />
        : chosen === "cloud" || !setup.offersMac ? <CloudAgents setup={setup} asked={!setup.offersMac} />
          : <PlaceChoice setup={setup} />}
      {turn.draftBinding ? <p className="dokod-chat-setup__note">{t("assistant.chatSetup.attachmentsKept")}</p> : null}
      <div className="dokod-chat-setup__actions">
        {chosen && setup.offersMac ? (
          <QuietAction testId="chat-setup-back" onClick={() => { setTaken(true); setup.choose(null); }}>
            {t("assistant.chatSetup.back")}
          </QuietAction>
        ) : null}
        <QuietAction testId="chat-setup-decline" onClick={() => { setTaken(false); setup.decline(true); }}>
          {t("assistant.chatSetup.decline")}
        </QuietAction>
      </div>
    </>
  );
}

function LoginAction({ setup, account }: { setup: AssistantChatSetup; account: AgentAccountService }) {
  const { t } = useDokodI18n();
  const { loginMethods } = useSnapshot(account.store);
  // A terminal sign-in to a Mac's Agent only runs in the dokod app on that Mac.
  const inApp = account.isLocal && !setup.localMac && loginMethods.length > 0 &&
    loginMethods.every((method) => method.kind === "terminal");
  return (
    <div className="dokod-chat-setup__row">
      <p className="dokod-chat-setup__note">
        {inApp
          ? t("assistant.chatSetup.macLoginHint", { agent: setup.agentLabel })
          : t(setup.setup?.request ? "assistant.chatSetup.loginHintRequest" : "assistant.chatSetup.loginHint")}
      </p>
      {inApp ? <OpenMacApp label={t("assistant.chatSetup.macOpen")} /> : (
        <Button type="button" size="xs" data-testid="chat-setup-login" onClick={setup.openLogin}>
          {t("assistant.chatSetup.loginAction")}
          <ArrowUpRightIcon size={11} aria-hidden />
        </Button>
      )}
    </div>
  );
}

function Progress({ setup, state }: { setup: AssistantChatSetup; state: ChatSetup }) {
  const { t } = useDokodI18n();
  const agent = setup.agentLabel;
  const { phase, failedStep, place } = state;
  const creating: StepState = phase === "creating" ? "doing" : failedStep === "create" ? "failed" : "done";
  const installing: StepState = creating !== "done" ? "todo"
    : phase === "installing" ? "doing" : failedStep === "install" ? "failed" : "done";
  const failure = (
    <span role="alert" className="dokod-chat-setup__error">{state.error}</span>
  );
  return (
    <>
      <p className="dokod-chat-setup__text">
        {phase === "failed"
          ? t(failedStep === "install" ? "assistant.chatSetup.failedInstall"
            : state.computerId ? "assistant.chatSetup.failedStart" : "assistant.chatSetup.failedCreate", { agent })
          : phase === "sign_in" ? t("assistant.chatSetup.needsLogin", { agent })
            : phase === "starting" ? t("assistant.chatSetup.starting")
              : t("assistant.chatSetup.preparing", { agent })}
      </p>
      <ol className="dokod-chat-setup__steps" data-testid="chat-setup-steps">
        <Step state={creating}>
          {place === "mac" ? t("assistant.chatSetup.stepMac")
            : t(creating === "done" ? "assistant.chatSetup.stepCreated" : "assistant.chatSetup.stepCreate")}
          {creating === "failed" ? failure : null}
        </Step>
        <Step state={installing}>
          {t(installing === "done" ? "assistant.chatSetup.stepInstalled" : "assistant.chatSetup.stepInstall", { agent })}
          {installing === "failed" ? failure : null}
        </Step>
        <Step state={phase === "starting" ? "done" : "todo"}>
          {t(phase === "starting" ? "assistant.chatSetup.stepUsable" : "assistant.chatSetup.stepLogin", { agent })}
        </Step>
      </ol>
      {place === "cloud" && setup.freePlan && (phase === "sign_in" || phase === "starting") ? (
        <FreePlanNotice terms={setup.freePlan} />
      ) : null}
      {phase === "sign_in" && setup.account ? <LoginAction setup={setup} account={setup.account} /> : null}
      {phase === "failed" ? (
        <div className="dokod-chat-setup__actions">
          <Button
            type="button"
            size="sm"
            data-testid="chat-setup-retry"
            onClick={() => setup.start(state.agentKey, state.computerId)}
          >
            {t("assistant.chatSetup.retry")}
          </Button>
          {state.request ? <span className="dokod-chat-setup__note">{t("assistant.chatSetup.failedKept")}</span> : null}
        </div>
      ) : null}
    </>
  );
}

/** What was set up, and the free-plan limits that keep applying to it. */
export function AssistantChatSetupSummary({ place, agentLabel, freePlan }: {
  place: ChatSetupPlace;
  agentLabel: string;
  freePlan: FreePlanTerms | null;
}) {
  const { t } = useDokodI18n();
  return (
    <div className="dokod-chat-setup dokod-chat-setup--summary" data-testid="chat-setup-summary">
      <p className="dokod-chat-setup__summary-lead">
        <SuccessLinedIcon size={14} aria-hidden />
        <span>
          {t(place === "mac" ? "assistant.chatSetup.doneMac" : "assistant.chatSetup.doneCloud", { agent: agentLabel })}
        </span>
      </p>
      {place === "cloud" && freePlan ? <FreePlanNotice terms={freePlan} compact /> : null}
    </div>
  );
}

/** The live part of doko's last reply while a new user has no computer. */
export function AssistantChatSetupPanel({ setup, turn }: { setup: AssistantChatSetup; turn: LightTrialTurn }) {
  const { t } = useDokodI18n();
  const state = setup.setup;
  if (state?.phase === "ready") {
    return (
      <div className="dokod-chat-setup" data-testid="chat-setup" data-phase="ready">
        <AssistantChatSetupSummary place={state.place} agentLabel={setup.agentLabel} freePlan={setup.freePlan} />
        <p className="dokod-chat-setup__text">
          <InfoLinedIcon size={14} aria-hidden />
          <span>{t(state.requestReturned ? "assistant.chatSetup.returned" : "assistant.chatSetup.doneIdle")}</span>
        </p>
      </div>
    );
  }
  return (
    <div className="dokod-chat-setup" data-testid="chat-setup" data-phase={state?.phase ?? "offer"}>
      {state && state.phase !== "choosing"
        ? <Progress setup={setup} state={state} />
        : <Offer setup={setup} turn={turn} />}
    </div>
  );
}
