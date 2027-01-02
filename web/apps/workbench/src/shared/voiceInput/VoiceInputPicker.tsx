import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { BareIconButton } from "@dokod/ui-system/components/bare-icon-button";
import { Button } from "@dokod/ui-system/components/button";
import { ConfirmationDialog } from "@dokod/ui-system/components/confirmation-dialog";
import {
  ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuTrigger,
} from "@dokod/ui-system/components/context-menu";
import {
  Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle,
} from "@dokod/ui-system/components/dialog";
import { Progress } from "@dokod/ui-system/components/progress";
import { Spinner } from "@dokod/ui-system/components/spinner";
import { OverflowTooltip, QuickTooltip } from "@dokod/ui-system/components/tooltip";
import {
  CheckIcon, DeleteIcon, DownloadIcon, RetryLinedIcon, StopIcon, SuccessLinedIcon, WarningLinedIcon,
} from "@dokod/ui-system/icons/system-icons";
import { isImeKeyboardEvent } from "@dokod/ui-system/utils";
import { useDokodI18n } from "../../i18n";
import { WorkbenchError } from "../WorkbenchError";
import {
  addVoiceInputPunctuation,
  getVoiceInputPackageState,
  getVoiceInputPick,
  pickVoiceInputLanguage,
  removeVoiceInputPackage,
  subscribeVoiceInputPackageStates,
  voiceInputDownloadBytes,
  voiceInputPackageInstalled,
  voiceInputPackageRemovable,
  voiceInputPunctuationOffer,
  voiceInputRemoval,
  voiceInputRemovalSuperseded,
  type VoiceInputRemoval,
} from "./voiceInputEngine";
import { useVoiceInputCatalog, useVoiceInputLanguage } from "./useVoiceInputLanguage";
import { voiceInputLanguages, type VoiceInputLanguage } from "./voiceInputRecommendation";
import "./voiceInputPicker.css";

/** Whether to delete a package, or to stop its download, kept as it was when the user pointed at the row. */
interface DeleteQuestion {
  row: VoiceInputLanguage;
  removal: VoiceInputRemoval;
}

export function VoiceInputPicker({
  open, onOpenChange, onReady,
}: {
  open: boolean;
  onOpenChange(open: boolean): void;
  /** Only the composer's first-run picker starts listening after an explicit choice. */
  onReady?(): void;
}) {
  const { t } = useDokodI18n();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        data-testid="voice-input-picker"
        layer={onReady ? "default" : "nested"}
        className="dokod-dialog voice-picker"
        closeLabel={t("common.actions.close")}
      >
        <DialogHeader>
          <DialogTitle>{t("common.chat.composer.voice.picker.title")}</DialogTitle>
          <DialogDescription>{t("common.chat.composer.voice.picker.description")}</DialogDescription>
        </DialogHeader>
        <LanguageList onReady={onReady} />
      </DialogContent>
    </Dialog>
  );
}

function LanguageList({ onReady }: { onReady?: () => void }) {
  const { locale, t } = useDokodI18n();
  const packages = useVoiceInputCatalog(true, true);
  const { label, language, selected } = useVoiceInputLanguage(packages);
  const [, refresh] = useState(0);
  const [notice, setNotice] = useState("");
  const [removing, setRemoving] = useState<DeleteQuestion | null>(null);
  const [menu, setMenu] = useState<DeleteQuestion | null>(null);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    const unsubscribe = subscribeVoiceInputPackageStates(() => refresh(n => n + 1));
    return () => {
      mounted.current = false;
      unsubscribe();
    };
  }, []);
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(""), 2200);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const latest = getVoiceInputPick();
  const busy = latest?.status === "downloading";
  const current = selected && voiceInputPackageInstalled(selected) ? language : undefined;
  const rows = voiceInputLanguages(packages ?? [], voiceInputPackageInstalled).map(row => {
    // Another tab can finish another package for this language; the row stays with the one it shows.
    const shown = busy && !latest.punctuation && row.language === latest.language
      ? packages?.find(pkg => pkg.id === latest.packageId)
      : row.language === current ? selected : undefined;
    return shown && shown.id !== row.pkg.id ? { ...row, pkg: shown, ready: voiceInputPackageInstalled(shown) } : row;
  });
  const picked = rows.find(row => row.language === latest?.language);
  // What a failed pick was for can have arrived since, or be on its way, from another tab.
  const settled = !busy && picked && (latest?.punctuation
    ? !voiceInputPunctuationOffer(picked.pkg)
    : voiceInputPackageInstalled(picked.pkg));
  const pick = settled ? null : latest;
  const active = settled ? undefined : picked;
  const percent = busy && pick
    ? Math.round((getVoiceInputPackageState(pick.punctuation ?? pick.packageId)?.progress ?? 0) * 100)
    : 0;
  const currentRow = rows.find(row => row.language === current);
  const offerRow = pick?.punctuation ? active : currentRow;
  const offer = offerRow ? voiceInputPunctuationOffer(offerRow.pkg) : null;
  const list = useRef<HTMLDivElement>(null);
  const [atEnd, setAtEnd] = useState(true);
  const [scrolled, setScrolled] = useState(false);

  // Restore the relevant row only on opening. Progress and selection updates never move the list.
  const initialLanguage = useRef(pick?.language);
  useLayoutEffect(() => {
    const element = list.current;
    if (!element) return;
    const buttons = Array.from(element.querySelectorAll("button"));
    const target = buttons.find(button => initialLanguage.current
      ? button.dataset.language === initialLanguage.current
      : button.getAttribute("aria-pressed") === "true");
    const cell = target?.parentElement;
    if (cell && cell.offsetTop + cell.offsetHeight > element.clientHeight - 12) {
      element.scrollTop = cell.offsetTop;
    }
    function measure() {
      if (!element) return;
      setScrolled(element.scrollTop > 1);
      setAtEnd(element.scrollTop + element.clientHeight >= element.scrollHeight - 1);
    }
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    element.addEventListener("scroll", measure);
    return () => {
      observer.disconnect();
      element.removeEventListener("scroll", measure);
    };
  }, [packages]);

  if (!packages || !rows.length) {
    return (
      <div role="status" className="flex items-center justify-center gap-2 py-8 text-[var(--text-secondary)]">
        {!packages && <Spinner size={16} />}
        {packages ? t("common.chat.composer.voice.picker.empty") : t("common.chat.composer.voice.picker.loading")}
      </div>
    );
  }

  async function choose(row: VoiceInputLanguage) {
    if (busy) return;
    if (row.language === current) return onReady?.();
    setNotice("");
    const added = rows.filter(other => !other.ready && row.pkg.languages.includes(other.language)).length;
    const switched = await pickVoiceInputLanguage(row.language, row.pkg);
    if (!switched || !mounted.current) return;
    // Its punctuation has not come and nobody is bringing it: the user decides before talking.
    if (onReady) return voiceInputPunctuationOffer(row.pkg)?.askFirst ? undefined : onReady();
    const name = label(row.language);
    setNotice(added > 1
      ? t("common.chat.composer.voice.picker.shared", { name, count: added })
      : t("common.chat.composer.voice.picker.selected", { name }));
  }

  async function addPunctuation(row: VoiceInputLanguage) {
    if (busy || !(await addVoiceInputPunctuation(row.language, row.pkg)) || !mounted.current) return;
    if (onReady) return onReady();
    setNotice(t("common.chat.composer.voice.picker.ready"));
  }

  function deleteQuestion(row: VoiceInputLanguage): DeleteQuestion | null {
    const removal = voiceInputRemoval(row.pkg);
    return removal && { row, removal };
  }

  /** In millions of bytes, as data plans count them, and never less than the download takes. */
  function size(bytes: number) {
    return t("common.chat.composer.voice.picker.size", { size: Math.ceil(bytes / 1_000_000) });
  }

  function navigate(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    if (isImeKeyboardEvent(event) || event.altKey || event.ctrlKey || event.metaKey) return;
    const step = { ArrowUp: -2, ArrowDown: 2, ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (!step) return;
    if (!rows[index + step]) return;
    event.preventDefault();
    const buttons = event.currentTarget.closest('[role="dialog"]')?.querySelectorAll<HTMLButtonElement>("[data-language]");
    buttons?.[index + step]?.focus();
  }

  function rowButton(row: VoiceInputLanguage, index: number) {
    const { language: code, pkg, ready } = row;
    const isCurrent = code === current;
    const disabled = busy || (isCurrent && !onReady);
    const isActive = code === active?.language && !pick?.punctuation;
    const availableState = isCurrent ? "current" : ready ? "ready" : "absent";
    const state = isActive ? (busy ? "busy" : "failed") : availableState;
    const name = label(code);
    const removable = voiceInputPackageRemovable(pkg);
    // The pointer is still on the row just picked; its progress or retry stays in view there.
    const deleteOnRow = removable && (pkg.id !== pick?.packageId || !!pick.punctuation);
    const deleteLabel = t("common.chat.composer.voice.picker.delete", { name });
    // The open menu keeps saying what it was opened for.
    const stops = menu?.row.language === code && !!menu.removal.download;
    const button = (
      <OverflowTooltip label={name} targetSelector=".voice-name">
        <Button
          variant="ghost"
          type="button"
          className="voice-row"
          data-testid={`voice-language-${code}`}
          data-language={code}
          aria-pressed={isCurrent}
          aria-disabled={disabled}
          sound={disabled ? false : undefined}
          onClick={() => void choose(row)}
          onKeyDown={event => navigate(event, index)}
        >
          <span className="voice-name truncate">{name}</span>
          <span className="voice-tag" data-status={state}>
            {state === "busy" && `${percent}%`}
            {state === "failed" && (
              <>
                <RetryLinedIcon aria-hidden />
                <span className="sr-only">{t("common.actions.retry")}</span>
                {size(voiceInputDownloadBytes(pkg))}
              </>
            )}
            {state === "current" && <><CheckIcon aria-hidden />{t("common.chat.composer.voice.picker.current")}</>}
            {state === "ready" && <><SuccessLinedIcon aria-hidden />{t("common.chat.composer.voice.picker.ready")}</>}
            {state === "absent" && <><DownloadIcon aria-hidden />{size(voiceInputDownloadBytes(pkg))}</>}
          </span>
        </Button>
      </OverflowTooltip>
    );
    return (
      <ContextMenu key={code} onOpenChange={open => { if (open) setMenu(deleteQuestion(row)); }}>
        <ContextMenuTrigger
          asChild
          disabled={!removable}
          onTouchEnd={event => {
            // A tap synthesized after a long press would dismiss the menu and select the language.
            if (event.currentTarget.dataset.state === "open") event.preventDefault();
          }}
        >
          <div className="voice-cell">
            {button}
            {deleteOnRow && (
              <QuickTooltip label={deleteLabel}>
                <BareIconButton
                  className="voice-delete"
                  data-testid={`voice-delete-${code}`}
                  aria-label={deleteLabel}
                  aria-haspopup="dialog"
                  onClick={() => setRemoving(deleteQuestion(row))}
                >
                  <DeleteIcon aria-hidden />
                </BareIconButton>
              </QuickTooltip>
            )}
          </div>
        </ContextMenuTrigger>
        <ContextMenuContent onCloseAutoFocus={event => event.preventDefault()}>
          <ContextMenuItem variant={stops ? "default" : "destructive"} onSelect={() => setRemoving(menu)}>
            {stops ? <StopIcon aria-hidden /> : <DeleteIcon aria-hidden />}
            {stops ? t("common.chat.composer.voice.picker.stop", { name }) : deleteLabel}
          </ContextMenuItem>
        </ContextMenuContent>
      </ContextMenu>
    );
  }

  const name = active ? label(active.language) : "";
  const downloading = pick?.punctuation
    ? t("common.chat.composer.voice.picker.punctuationDownloading")
    : t("common.chat.composer.voice.picker.downloading", { name });
  const failure = pick?.status === "unavailable"
    ? t("common.chat.composer.voice.picker.unavailable")
    : pick?.punctuation
      ? t("common.chat.composer.voice.picker.punctuationFailed", { size: size(offer?.sizeBytes ?? 0) })
      : t("common.chat.composer.voice.picker.failed", { name });
  const offered = offer
    ? t("common.chat.composer.voice.picker.punctuationOffer", { size: size(offer.sizeBytes) })
    : "";
  const startWithout = onReady && (
    <Button type="button" variant="ghost" size="sm" onClick={onReady}>
      {t("common.chat.composer.voice.picker.punctuationSkip")}
    </Button>
  );
  // Only these messages are announced; the buttons beside them stay outside the live region.
  const announcement = busy ? downloading : active ? failure : notice || offered;
  return (
    <>
      <div className="voice-list" data-scrolled={scrolled} data-end={atEnd}>
        <div className="voice-scroll" ref={list}>{rows.map(rowButton)}</div>
      </div>
      <div className="voice-feedback" data-status={!busy && active ? "failed" : undefined}>
        <span role="status" className="sr-only">{announcement}</span>
        {busy ? (
          <>
            <span className="truncate" aria-hidden>{downloading}</span>
            <Progress value={percent} tone="brand" className="h-1 max-w-42 flex-1" aria-label={downloading} />
          </>
        ) : active ? (
          <>
            <WarningLinedIcon aria-hidden size={15} />
            <span className="min-w-0 flex-1" aria-hidden>{failure}</span>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => void (pick?.punctuation ? addPunctuation(active) : choose(active))}
            >
              {t("common.actions.retry")}
            </Button>
            {pick?.punctuation && startWithout}
          </>
        ) : notice ? (
          <><CheckIcon aria-hidden size={15} className="text-[var(--success)]" /><span aria-hidden>{notice}</span></>
        ) : offer && offerRow ? (
          <>
            <span className="min-w-0 flex-1" aria-hidden>{offered}</span>
            <Button type="button" variant="ghost" size="sm" onClick={() => void addPunctuation(offerRow)}>
              {t("common.chat.composer.voice.picker.punctuationAdd")}
            </Button>
            {startWithout}
          </>
        ) : null}
      </div>
      {removing && (
        <RemoveConfirmation
          name={label(removing.row.language)}
          languages={new Intl.ListFormat(locale).format(removing.row.pkg.languages.map(label))}
          removal={removing.removal}
          superseded={voiceInputRemovalSuperseded(removing.removal)}
          onClose={done => {
            setRemoving(null);
            if (done) setNotice(t(`common.chat.composer.voice.picker.${done}`, { name: label(removing.row.language) }));
            // The delete button may be gone; its row stays.
            list.current?.querySelector<HTMLElement>(`[data-language="${removing.row.language}"]`)?.focus();
          }}
        />
      )}
    </>
  );
}

function RemoveConfirmation({ name, languages, removal, superseded, onClose }: {
  name: string;
  /** Every language the package is for; they all go with it. */
  languages: string;
  removal: VoiceInputRemoval;
  /** What it asks about has been finished, replaced or deleted since, so there is nothing left to answer. */
  superseded: boolean;
  onClose(done?: "deleted" | "stopped"): void;
}) {
  const { t } = useDokodI18n();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<"in-use" | "failed" | null>(null);
  useEffect(() => {
    if (superseded && !busy) onClose();
  });
  async function deletePackage() {
    setBusy(true);
    setProblem(null);
    const result = await removeVoiceInputPackage(removal);
    if (result === "removed") return onClose("deleted");
    if (result === "stopped") return onClose("stopped");
    if (result === "superseded") return onClose();
    setBusy(false);
    setProblem(result);
  }
  const stops = !!removal.download;
  return (
    <ConfirmationDialog
      open
      layer="nested"
      tone={stops ? "default" : "destructive"}
      title={t(stops ? "common.chat.composer.voice.picker.stop" : "common.chat.composer.voice.picker.delete", { name })}
      description={stops
        ? t("common.chat.composer.voice.picker.stopHint")
        : t("common.chat.composer.voice.picker.deleteHint", { languages })}
      cancelLabel={t("common.actions.cancel")}
      confirmLabel={stops ? t("common.chat.composer.voice.picker.stopConfirm") : t("common.actions.delete")}
      confirmBusy={busy}
      onConfirm={() => void deletePackage()}
      onOpenChange={open => { if (!open && !busy) onClose(); }}
    >
      {problem && (
        <WorkbenchError layout="compact" message={t(problem === "in-use"
      ? "common.chat.composer.voice.picker.deleteInUse"
      : "common.chat.composer.voice.picker.deleteFailed")} />
      )}
    </ConfirmationDialog>
  );
}
