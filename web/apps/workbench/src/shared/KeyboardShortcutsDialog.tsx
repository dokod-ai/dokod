import { Fragment, useLayoutEffect, useState, type FocusEvent, type MouseEvent } from "react";
import { useSnapshot } from "valtio";
import { Button } from "@dokod/ui-system/components/button";
import { ConfirmationDialog } from "@dokod/ui-system/components/confirmation-dialog";
import { Switch } from "@dokod/ui-system/components/switch";
import { QuickTooltip } from "@dokod/ui-system/components/tooltip";
import { UndoIcon } from "@dokod/ui-system/icons/system-icons";
import { isImeKeyboardEvent } from "@dokod/ui-system/utils";
import { useDokodI18n } from "../i18n";
import type { SettingsService } from "../modules/settings/contract";
import { isMacPlatform } from "./platformShortcut";
import {
  assignShortcut, formatShortcut, recordShortcut, shortcutDefaults, shortcutKey, shortcutKeys, shortcutOwner,
  shortcutRefusal, unassignShortcut, VOICE_INPUT_HOLD_KEY, type ShortcutId, type ShortcutRefusal,
} from "./shortcuts";
import { isVoiceInputSupported } from "./voiceInput/voiceInputSupport";

/** One action. `label` and `hint` name copy under `common.shortcuts`. */
interface ShortcutRow {
  readonly label: string;
  readonly hint?: string;
  /** Keys the user can change; several are alternatives for the same action. */
  readonly bindings?: readonly ShortcutId[];
  /** Keys that are always the same, in display order. */
  readonly fixed?: readonly string[];
}

/** Grouped by where the user is when pressing the key, not by whether it can be changed. */
function shortcutGroups(
  mac: boolean, label: (id: string) => string,
): readonly (readonly [string, readonly ShortcutRow[]])[] {
  return [
    ["groupInput", [
      { label: "sendMessage", fixed: ["Enter"] },
      { label: "newline", fixed: [mac ? "⇧" : "Shift", "Enter"] },
      { label: "mentionRef", fixed: ["@"] },
      { label: "workflow", fixed: ["$"] },
      { label: "chooseComputer", hint: "chooseComputerHint", fixed: ["/"] },
      { label: "quoteSelection", fixed: ["R"] },
      { label: "recallSent", hint: "recallSentHint", fixed: ["↑"] },
      { label: "voiceInput", hint: "voiceInputHint", bindings: ["voiceInput"] },
      { label: "voiceInputHold", hint: "voiceInputHoldHint", bindings: ["voiceInputHold"] },
    ]],
    ["groupConversation", [
      { label: "findInConversation", hint: "findInConversationHint", bindings: ["findInConversation"] },
    ]],
    ["groupLists", [
      { label: "archiveItem", hint: "archiveItemHint", bindings: ["archiveItem"] },
      { label: "undoAction", hint: "undoActionHint", bindings: ["undoAction"] },
    ]],
    ["groupFiles", [
      { label: "renameFile", bindings: ["renameFile"] },
      { label: "trashFile", hint: mac ? "trashFileHint" : undefined, bindings: ["trashFileAlt", "trashFile"] },
      { label: "zoomIn", bindings: ["zoomIn", "zoomInAlt"] },
      { label: "zoomOut", bindings: ["zoomOut"] },
      { label: "resetZoom", bindings: ["resetZoom"] },
    ]],
    ["groupOther", [
      { label: "openSearch", bindings: ["openSearch"] },
      { label: "saveAutomation", bindings: ["saveAutomation"] },
      { label: "closeDrawer", fixed: ["Esc"] },
      { label: "renameTab", fixed: [label("doubleClickKey")] },
      { label: "closeTab", fixed: [label("middleClickKey")] },
    ]],
  ];
}

interface Refused {
  readonly reason: ShortcutRefusal | "duplicate";
  readonly key: string;
}

type EditState =
  | { type: "record"; id: ShortcutId; refused?: Refused }
  | { type: "conflict"; id: ShortcutId; key: string; owner: ShortcutId; typedKey?: string };

const keycapClass = "inline-flex min-h-6.5 min-w-7.5 items-center justify-center gap-1 rounded-[var(--radius-badge)] px-2 font-sans type-meta-strong";

function Keys({ keys, mac }: { keys: readonly string[]; mac: boolean }) {
  return keys.map((key, index) => (
    <Fragment key={index}>
      {index > 0 && !mac && <span className="text-[var(--text-tertiary)]">+</span>}
      <span className="[overflow-wrap:anywhere]">{key}</span>
    </Fragment>
  ));
}

function FixedKey({ keys, mac }: { keys: readonly string[]; mac: boolean }) {
  return (
    <kbd className={`${keycapClass} bg-[var(--transparency-block)] text-[var(--text-secondary)]`}>
      <Keys keys={keys} mac={mac} />
    </kbd>
  );
}

/** Keeps the keyboard on the recorded key while its own buttons go away. */
function focusBinding(within: Element | null) {
  within?.closest("[data-shortcut-binding]")?.querySelector<HTMLElement>("button[data-shortcut]")?.focus({ preventScroll: true });
}

export function KeyboardShortcutsContent({ service }: { service: SettingsService }) {
  const { t } = useDokodI18n();
  const { ready, preferences } = useSnapshot(service.store);
  const overrides = preferences.shortcuts;
  const [edit, setEdit] = useState<EditState>();
  const mac = isMacPlatform();
  const label = (id: string) => t(`common.shortcuts.${id}`);
  // Listed wherever the composer offers voice input: the desktop shell and the Web workbench.
  const [voiceInputSupported] = useState(isVoiceInputSupported);
  const groups = shortcutGroups(mac, label);
  const rowOf = (id: ShortcutId) => groups.flatMap(([, rows]) => rows).find(row => row.bindings?.includes(id));
  const actionLabel = (id: ShortcutId) => label(rowOf(id)?.label ?? id);
  const isListed = (id: ShortcutId) =>
    shortcutDefaults[id] !== "" && (voiceInputSupported || (id !== "voiceInput" && id !== "voiceInputHold"));

  function commit(id: ShortcutId, key: string, typedKey?: string, confirmed?: ShortcutId) {
    const current = service.store.preferences.shortcuts;
    const owner = shortcutOwner(current, key);
    if (owner && owner !== id && owner !== confirmed) {
      setEdit({ type: "conflict", id, key, owner, typedKey });
      return;
    }
    const next = assignShortcut(current, id, key, typedKey);
    if (shortcutKey(current, id) !== key || current.openSearchOptionKey !== next.openSearchOptionKey) {
      service.update("shortcuts", next);
    }
    setEdit(undefined);
  }

  function unassign(id: ShortcutId) {
    const current = service.store.preferences.shortcuts;
    if (shortcutKey(current, id)) service.update("shortcuts", unassignShortcut(current, id));
    setEdit(undefined);
  }

  function record(id: ShortcutId, key: string, typedKey?: string) {
    const owner = shortcutOwner(service.store.preferences.shortcuts, key);
    const reason = shortcutRefusal(id, key, mac)
      ?? (owner && owner !== id && rowOf(id)?.bindings?.includes(owner) ? "duplicate" : undefined);
    if (reason) setEdit({ type: "record", id, refused: { reason, key } });
    else commit(id, key, typedKey);
  }

  function refusalText({ reason, key: chord }: Refused, id: ShortcutId) {
    const key = formatShortcut(chord, mac);
    switch (reason) {
      case "reserved": return t("common.shortcuts.refusedReserved", { key });
      case "textEditing": return t("common.shortcuts.refusedTextEditing", { key });
      case "formatting": return t("common.shortcuts.refusedFormatting", { key });
      case "trashOnly": return t("common.shortcuts.refusedTrashOnly", { key });
      case "duplicate": return t("common.shortcuts.refusedDuplicate", { key });
      case "needsModifier": {
        const modifiers = mac ? ["⌘", "⌃", "⌥"] : ["Ctrl", "Alt"];
        // Voice input cannot use Option or Alt: typing produces characters with it.
        return t("common.shortcuts.refusedNeedsModifier", {
          keys: (id === "voiceInput" ? modifiers.slice(0, -1) : modifiers).join(" / "),
        });
      }
      case "invalid": return label("invalid");
    }
  }

  const recording = edit?.type === "record" ? edit.id : undefined;
  useLayoutEffect(() => {
    if (!recording) return;
    const cancel = () => setEdit(undefined);
    // Capture before the dialog's document-level Escape handler and page actions.
    const capture = (event: KeyboardEvent) => {
      if (event.defaultPrevented || isImeKeyboardEvent(event)) return;
      // Tab reaches the buttons beside the key; leaving them ends recording through blur.
      if (event.key === "Tab") return;
      const button = event.target instanceof Element ? event.target.closest("[data-shortcut-controls]") : null;
      if (button && event.key !== "Escape") return;
      event.stopImmediatePropagation();
      event.preventDefault();
      if (event.repeat) return;
      if (event.key === "Escape") {
        focusBinding(button);
        return cancel();
      }
      if (["Meta", "Control", "Shift", "Alt", "CapsLock", "AltGraph", "Fn"].includes(event.key)) return;
      record(recording, recordShortcut(event, mac), mac && event.altKey ? event.key : undefined);
    };
    window.addEventListener("keydown", capture, true);
    window.addEventListener("blur", cancel);
    return () => {
      window.removeEventListener("keydown", capture, true);
      window.removeEventListener("blur", cancel);
    };
  }, [recording, mac, service]);

  function renderHold(id: ShortcutId, name: string) {
    // Held keys are not recorded: the binding is either on or off.
    // Holding a key reads as a phrase around the key, e.g. "Hold ⌥"; the key itself is a keycap.
    const [before = "", after = ""] = t("common.shortcuts.holdKey", { key: "\u0000" }).split("\u0000");
    return (
      <div key={id} className="flex max-w-full items-center gap-2 type-meta text-[var(--text-tertiary)]">
        {before.trim() && <span>{before.trim()}</span>}
        <FixedKey keys={shortcutKeys(shortcutDefaults[id], mac)} mac={mac} />
        {after.trim() && <span>{after.trim()}</span>}
        <Switch data-shortcut={id} aria-label={name} disabled={!ready}
          checked={shortcutKey(overrides, id) !== ""}
          onCheckedChange={checked => checked ? commit(id, shortcutDefaults[id]) : unassign(id)} />
      </div>
    );
  }

  function renderBinding(id: ShortcutId, name: string) {
    if (shortcutDefaults[id] === VOICE_INPUT_HOLD_KEY) return renderHold(id, name);
    const active = recording === id;
    const changed = overrides[id] !== undefined;
    const chord = shortcutKey(overrides, id);
    const reset = label("reset") + " (" + formatShortcut(shortcutDefaults[id], mac) + ")";
    function keepRecordingUntilClick(event: MouseEvent<HTMLButtonElement>) {
      // A blur on mousedown would shrink the recording key and move the target before mouseup.
      if (recording && event.button === 0) event.preventDefault();
    }
    function stopWhenFocusLeaves(event: FocusEvent<HTMLDivElement>) {
      if (event.currentTarget.contains(event.relatedTarget)) return;
      setEdit(prev => prev?.type === "record" && prev.id === id ? undefined : prev);
    }
    return (
      <div key={id} data-shortcut-binding className="flex max-w-full items-center gap-1" onBlur={stopWhenFocusLeaves}>
        {changed && !active && (
          <QuickTooltip label={reset}>
            <Button type="button" size="icon-sm" variant="ghost"
              onMouseDown={keepRecordingUntilClick}
              aria-label={reset + " " + name} onClick={() => commit(id, shortcutDefaults[id])}>
              <UndoIcon aria-hidden className="size-3.5" />
            </Button>
          </QuickTooltip>
        )}
        <QuickTooltip label={label("edit")} disabled={active}>
          <span className="inline-flex max-w-full">
            <Button type="button" size="sm" variant={active || changed ? "brand-soft" : "outline"}
              disabled={!ready}
              aria-label={[t("common.actions.edit"), name, formatShortcut(chord, mac) || label("unbound")].join(" ")}
              aria-pressed={active}
              data-shortcut={id}
              data-shortcut-recording={active || undefined}
              className={`${keycapClass} h-auto shrink whitespace-normal py-1 hover:border-[var(--border-focus)] hover:text-[var(--text-link)] aria-pressed:border-[var(--text-link)] aria-pressed:ring-2 aria-pressed:ring-[var(--border-focus)]`}
              onMouseDown={active ? undefined : keepRecordingUntilClick}
              onClick={event => {
                event.currentTarget.focus({ preventScroll: true });
                setEdit({ type: "record", id });
              }}>
              {active ? label("press") : chord ? (
                <kbd className="inline-flex max-w-full items-center gap-1 font-sans">
                  <Keys keys={shortcutKeys(chord, mac)} mac={mac} />
                </kbd>
              ) : label("unbound")}
            </Button>
          </span>
        </QuickTooltip>
        {active && (
          // After the key in tab order, before it on screen.
          <div data-shortcut-controls className="order-first flex items-center">
            {chord && (
              <Button type="button" size="xs" variant="ghost" aria-label={label("unassign") + " " + name}
                onMouseDown={keepRecordingUntilClick}
                onClick={event => { focusBinding(event.currentTarget); unassign(id); }}>
                {t("common.actions.remove")}
              </Button>
            )}
            <Button type="button" size="xs" variant="ghost"
              onMouseDown={keepRecordingUntilClick}
              onClick={event => { focusBinding(event.currentTarget); setEdit(undefined); }}>
              {t("common.actions.cancel")}
            </Button>
          </div>
        )}
      </div>
    );
  }

  function renderRow(row: ShortcutRow) {
    const name = label(row.label);
    const bindings = row.bindings?.filter(isListed);
    if (bindings && bindings.length === 0) return null;
    const editing = edit?.type === "record" && bindings?.includes(edit.id) ? edit : undefined;
    return (
      <li key={row.label} className="flex min-h-10.5 flex-wrap items-center justify-between gap-x-4 gap-y-1.5 px-5 py-1.5 data-[recording=true]:bg-[var(--dokod-brand-soft)] max-sm:px-3"
        data-recording={editing !== undefined}>
        <div className="min-w-0 flex-[1_1_9rem] [overflow-wrap:anywhere]">
          <span className="type-small text-[var(--text-primary)]">{name}</span>
          {row.hint && !editing && <div className="type-meta text-[var(--text-tertiary)]">{label(row.hint)}</div>}
          <div role="status" className="type-meta text-[var(--text-link)]">
            {editing && (editing.refused ? refusalText(editing.refused, editing.id) : label("recording"))}
          </div>
        </div>
        <div className="ml-auto flex max-w-full flex-wrap items-center justify-end gap-2">
          {row.fixed && <FixedKey keys={row.fixed} mac={mac} />}
          {bindings?.map((id, index) => (
            <Fragment key={id}>
              {index > 0 && <span className="type-meta text-[var(--text-tertiary)]">{label("or")}</span>}
              {renderBinding(id, name)}
            </Fragment>
          ))}
        </div>
      </li>
    );
  }

  return (
    <div className="flex min-w-0 flex-col gap-5" data-testid="keyboard-shortcuts-panel">
      <p className="m-0 -mb-1 px-0.5 type-meta text-[var(--text-tertiary)]">{label("editHint")}</p>
      {groups.map(([title, rows]) => (
        <section key={title} className="flex min-w-0 flex-col gap-2">
          <h3 className="m-0 px-0.5 type-meta-strong text-[var(--text-tertiary)]">{label(title)}</h3>
          <ul className="dokod-settings-card m-0 list-none divide-y divide-[var(--surface-divider)] p-0">
            {rows.map(renderRow)}
          </ul>
        </section>
      ))}
      {edit?.type === "conflict" && (
        <ConfirmationDialog
          open layer="nested"
          title={label("conflict")}
          description={t("common.shortcuts.conflictDetail", {
            key: formatShortcut(edit.key, mac), action: actionLabel(edit.owner), target: actionLabel(edit.id),
          })}
          cancelLabel={t("common.actions.cancel")}
          confirmLabel={label("replace")}
          onOpenChange={open => { if (!open) setEdit(undefined); }}
          onConfirm={() => commit(edit.id, edit.key, edit.typedKey, edit.owner)}
        />
      )}
    </div>
  );
}
