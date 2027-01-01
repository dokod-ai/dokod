import { Suspense, useEffect, useRef, useState } from "react";
import { useSnapshot } from "valtio";
import { useService } from "@dokod/infra/di";
import { ensureI18nNamespaces } from "../../../i18n";
import { computerChoiceStore } from "../../../shared/computerChoice";
import { preloadableLazy } from "../../../shared/preloadableLazy";
import { OverlayErrorBoundary } from "../../../shared/SurfaceErrorBoundary";
import { scopedUxStorageKey, useUxGuidanceAccount } from "../../../shared/uxDiscoveryGuidance";
import { IAccountCredits } from "../../account-credits/contract";
import { computerChoice, IComputerDirectory } from "../../computer-directory/contract";

const askedKey = "dokod.computer.keepAsked";

const keepComputersDialog = preloadableLazy(async () => {
  const [{ KeepComputersDialog }] = await Promise.all([import("./KeepComputersDialog"), ensureI18nNamespaces(["workspaces"])]);
  return { default: KeepComputersDialog };
});

function readAsked(key: string): string {
  try {
    return (key && window.localStorage.getItem(key)) || "";
  } catch {
    return "";
  }
}

/**
 * Asks which Cloud Computers to keep once the plan suspended some for their number, once more shortly before they are
 * deleted, and whenever a surface requests it. The answer to "asked already" is remembered in this browser.
 */
export function KeepComputersDialogGate() {
  const directory = useService(IComputerDirectory);
  const { computers, synced } = useSnapshot(directory.store).directory;
  const minutes = useSnapshot(useService(IAccountCredits).store).machineMinutes;
  const { nonce } = useSnapshot(computerChoiceStore);
  const key = scopedUxStorageKey(askedKey, useUxGuidanceAccount());
  const [open, setOpen] = useState(false);
  const askedNow = useRef("");
  const answeredNonce = useRef(nonce);
  // A cached list may still show a suspension an upgrade has since ended.
  const choice = synced && minutes ? computerChoice(computers as Parameters<typeof computerChoice>[0], minutes.limits?.maxRetained ?? 0, Date.now()) : null;
  const occasion = choice?.occasion ?? "";

  useEffect(() => {
    const requested = answeredNonce.current !== nonce;
    answeredNonce.current = nonce;
    if (!occasion) return;
    if (requested || (key && askedNow.current !== occasion && readAsked(key) !== occasion)) {
      directory.prepareKeep();
      setOpen(true);
    }
  }, [directory, key, nonce, occasion]);

  if (!choice || !minutes || !open) return null;
  const close = () => {
    setOpen(false);
    askedNow.current = occasion;
    try {
      if (key) window.localStorage.setItem(key, occasion);
    } catch {
      // Without storage it is not asked again until the page reloads.
    }
  };
  return (
    <OverlayErrorBoundary open={open} onDismiss={close}>
      <Suspense fallback={null}>
        <keepComputersDialog.Component choice={choice} plan={minutes.plan} onClose={close} />
      </Suspense>
    </OverlayErrorBoundary>
  );
}
