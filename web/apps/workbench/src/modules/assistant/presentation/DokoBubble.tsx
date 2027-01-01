import { useLayoutEffect, useRef, useState, type RefObject } from "react";
import { createPortal, flushSync } from "react-dom";
import { Button } from "@dokod/ui-system/components/button";
import type { PersonaCat } from "../domain/personaCats";
import "./dokoPlay.css";
import { DokoAccent, DokoPaw, DokoPlayHint } from "./DokoPlayHint";
export { DokoPlayHint };
import { isImeKeyboardEvent } from "@dokod/ui-system/utils";
import { useDokodI18n, type DokodLocale } from "../../../i18n";
import "./dokoBubble.css";

interface DokoBubbleProps {
  readonly cat: PersonaCat;
  readonly anchor: RefObject<HTMLSpanElement | null>;
  /** Whether the cat may ask now. A question does not outlast it. */
  readonly available: boolean;
  /** Whether a point of the page is on the head as it is drawn right now. */
  readonly overHead: (clientX: number, clientY: number) => boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onPlay: () => void;
}

/** Outside both the head and the way to the bubble. Bridges a crooked move and lets a flyby be read. */
const LEAVE_MS = 320;
/** The head floats by less than this. More means that it moved, for example to make room for a browser. */
const DRIFT_PX = 10;
const DRIFT_CHECK_MS = 250;
/** From the drawn outline to the bubble: the tail and a sliver of air. */
const TAIL_PX = 10;
const EDGE_PX = 10;
const CONTROLS = '.dokod-muse-corner-actions button, [data-slot="voice-call"] button';

// Local character dialogue. Nothing here reads from or writes to the conversation.
const questions: Record<DokodLocale, string> = {
  "zh-CN": "一起玩？",
  "zh-TW": "一起玩？",
  en: "Play?",
  ja: "一緒に遊ぶ？",
  ko: "같이 놀까?",
  de: "Spielen wir?",
  es: "¿Jugamos?",
  fr: "On joue\u202f?",
  it: "Giochiamo?",
  "pt-BR": "Vamos brincar?",
  tr: "Oynayalım mı?",
  ru: "Поиграем?",
};

const playHints: Record<DokodLocale, string> = {
  "zh-CN": "按 Esc 让 doko 回去",
  "zh-TW": "按 Esc 讓 doko 回去",
  en: "Press Esc to send doko back",
  ja: "Esc で doko を戻す",
  ko: "Esc를 눌러 doko를 돌려보내세요",
  de: "Esc schickt doko zurück",
  es: "Pulsa Esc para que doko vuelva",
  fr: "Échap pour faire revenir doko",
  it: "Premi Esc per far tornare doko",
  "pt-BR": "Pressione Esc para doko voltar",
  tr: "doko’yu geri göndermek için Esc’ye bas",
  ru: "Esc вернёт doko на место",
};

export function useDokoPlayHint(): string {
  const { locale } = useDokodI18n();
  return playHints[locale];
}

/** The visible head in page coordinates. */
interface Head {
  readonly cheekX: number;
  readonly cheekY: number;
  readonly midX: number;
  readonly midY: number;
  readonly top: number;
}

/** Reads the head off its drawn outline, so that the tail also finds it at the desk or beside a browser. */
function findHead(wrap: Element, overHead: DokoBubbleProps["overHead"]): Head | null {
  const box = wrap.getBoundingClientRect();
  const x0 = box.left + box.width / 2;
  const y0 = box.top + box.height / 2;
  const rows: { y: number; left: number; right: number }[] = [];
  for (let y = y0 - 66; y <= y0 + 54; y += 6) {
    let left = Infinity;
    let right = -Infinity;
    for (let x = x0 - 110; x <= x0 + 60; x += 5) {
      if (!overHead(x, y)) continue;
      left = Math.min(left, x);
      right = x;
    }
    if (right >= left) rows.push({ y, left, right });
  }
  const first = rows[0];
  const last = rows.at(-1);
  if (!first || !last) return null;
  // Below the ears, the widest row is the cheek.
  const face = rows.filter(row => row.y >= first.y + (last.y - first.y) * 0.35);
  const edge = Math.min(...face.map(row => row.left));
  const level = face.filter(row => row.left === edge);
  const cheekY = (level[0]!.y + level.at(-1)!.y) / 2;
  let cheekX = edge;
  for (let i = 0; i < 5 && overHead(cheekX - 1, cheekY); i++) cheekX -= 1;
  return {
    cheekX,
    cheekY,
    midX: (edge + Math.max(...face.map(row => row.right))) / 2,
    midY: (first.y + last.y) / 2,
    top: first.y - 3,
  };
}

/** Beside the cheek. Where a browser or a long word leaves no room there, over the head between the ears. */
function place(card: HTMLElement, wrap: Element, profile: Element, head: Head) {
  const box = wrap.getBoundingClientRect();
  const rail = profile.getBoundingClientRect();
  const label = card.querySelector<HTMLElement>(".dokod-doko-bubble__label");
  const put = (side: "cheek" | "crown", x: number, y: number, room: number) => {
    card.dataset.side = side;
    card.style.setProperty("--doko-x", `${x - box.left}px`);
    card.style.setProperty("--doko-y", `${y - box.top}px`);
    card.style.setProperty("--doko-room", `${Math.max(0, room)}px`);
  };
  const left = rail.left + EDGE_PX;
  const beside = head.cheekX - TAIL_PX - left;
  card.toggleAttribute("data-tight", beside < 88);
  put("cheek", head.cheekX - TAIL_PX, head.cheekY, beside);
  if (beside >= 72 && label && label.scrollWidth <= label.clientWidth + 1) return;

  card.removeAttribute("data-tight");
  const edges = Array.from(profile.querySelectorAll(CONTROLS), button => button.getBoundingClientRect())
    .filter(rect => rect.width).map(rect => rect.left);
  const right = Math.min(rail.right, ...edges) - EDGE_PX;
  put("crown", left, head.top, right - left);
  const { offsetWidth: width, offsetHeight: height } = card;
  const x = Math.max(left, Math.min(head.midX - width / 2, right - width));
  put("crown", x, Math.max(head.top - 7, rail.top + EDGE_PX + height), right - left);
  card.style.setProperty("--doko-tail", `${Math.max(16, Math.min(head.midX - x, width - 16))}px`);
}

export function DokoBubble({ cat, anchor, available, overHead, onOpenChange, onPlay }: DokoBubbleProps) {
  const { locale } = useDokodI18n();
  const question = questions[locale];
  const [asked, setAsked] = useState(false);
  const [accepted, setAccepted] = useState(false);
  const open = asked && available;
  const bubble = useRef<HTMLDivElement>(null);
  const aimed = useRef<Head | null>(null);
  const headTest = useRef(overHead);
  headTest.current = overHead;

  useLayoutEffect(() => {
    if (!open) return;
    onOpenChange(true);
    return () => onOpenChange(false);
  }, [open, onOpenChange]);

  // Before the paint, so that the first visible frame is already in place.
  useLayoutEffect(() => {
    const card = bubble.current;
    const trigger = anchor.current?.closest<HTMLButtonElement>(".dokod-muse-avatar-btn");
    const wrap = trigger?.closest(".dokod-muse-avatar-wrap");
    const profile = trigger?.closest(".dokod-muse-profile");
    if (!card || !trigger || !wrap || !profile) return;
    if (!open) {
      // Keep the keyboard's place when the bubble goes.
      if (card.contains(document.activeElement)) trigger.focus({ preventScroll: true });
      return;
    }
    aimed.current = null;
    const aim = () => {
      const head = findHead(wrap, headTest.current);
      const last = aimed.current;
      if (!head || (last && Math.hypot(head.cheekX - last.cheekX, head.cheekY - last.cheekY) <= DRIFT_PX)) return;
      aimed.current = head;
      place(card, wrap, profile, head);
    };
    aim();
    // Never pull the button away from under the pointer.
    const timer = window.setInterval(() => { if (!card.matches(":hover")) aim(); }, DRIFT_CHECK_MS);
    return () => window.clearInterval(timer);
  }, [anchor, open, question]);

  useLayoutEffect(() => {
    if (!available) {
      setAsked(false);
      return;
    }
    const trigger = anchor.current?.closest<HTMLButtonElement>(".dokod-muse-avatar-btn");
    const wrap = trigger?.closest(".dokod-muse-avatar-wrap");
    const profile = trigger?.closest(".dokod-muse-profile");
    if (!trigger || !wrap || !profile) return;

    const listeners = new window.AbortController();
    const { signal } = listeners;
    const capture = { capture: true, signal };
    let asking = false;
    let byKeyboard = false;
    /** Answered with a no on the head. Asks again once the pointer has left it. */
    let declined = false;
    let pointer: { x: number; y: number } | null = null;
    let tabbed = false;
    let exit: number | undefined;

    const stay = () => {
      window.clearTimeout(exit);
      exit = undefined;
    };
    const ask = (keyboard: boolean) => {
      if (document.hidden || trigger.disabled || trigger.closest('[inert],[aria-hidden="true"]') ||
          profile.querySelector('[data-slot="voice-call"][data-active]')) return;
      stay();
      asking = true;
      byKeyboard = keyboard;
      // In the frame of the pointer that reached the head, not in a later one.
      flushSync(() => setAsked(true));
    };
    const close = () => {
      stay();
      asking = false;
      setAsked(false);
    };
    const focused = () => (byKeyboard && trigger.matches(":focus-visible")) ||
      !!bubble.current?.matches(":focus-within");
    const leave = () => {
      if (!asking) return;
      exit ??= window.setTimeout(() => {
        exit = undefined;
        if (!focused()) close();
      }, LEAVE_MS);
    };

    // The head may be drawn beside its button, over the bare rail. Anything else on top is not the cat.
    const bare = (target: Element | null) =>
      target === profile || target === wrap || trigger.contains(target);
    // The head floats, so its edge may slip from under a pointer at rest.
    const onHead = (x: number, y: number) => {
      const head = aimed.current;
      return headTest.current(x, y) ||
        (head !== null && headTest.current(x + (head.midX - x) * 0.15, y + (head.midY - y) * 0.15));
    };
    const decline = () => {
      if (asking) close();
      declined = pointer !== null && onHead(pointer.x, pointer.y);
    };
    const dismiss = () => { if (asking) decline(); };
    /** On the head, on the bubble or anywhere on the way between them. */
    const kept = (x: number, y: number) => {
      if (onHead(x, y)) return true;
      const to = bubble.current?.getBoundingClientRect();
      if (!to) return false;
      const { midX, midY } = aimed.current ?? { midX: to.right, midY: to.bottom };
      return x >= Math.min(to.left, midX) - 10 && x <= Math.max(to.right, midX) + 10 &&
        y >= Math.min(to.top, midY) - 10 && y <= Math.max(to.bottom, midY) + 10;
    };

    // A move to the other end of the rail is a new interaction. Never
    // bridge the invitation to a control or replay coalesced samples over it.
    const transfer = (event: Event) => {
      if (!(event.target instanceof Element) || !event.target.closest(CONTROLS)) return false;
      declined = false;
      if (asking) flushSync(close);
      return true;
    };
    window.addEventListener("pointerover", transfer, capture);
    window.addEventListener("pointermove", event => {
      if (event.pointerType === "touch" || transfer(event)) return;
      const { clientX: x, clientY: y } = event;
      pointer = { x, y };
      if (asking) {
        if (kept(x, y)) stay();
        else leave();
        return;
      }
      if (declined) {
        declined = onHead(x, y);
        return;
      }
      // A stroke, click or drag is a different interaction.
      if (event.buttons) return;
      const box = wrap.getBoundingClientRect();
      const midX = box.left + box.width / 2;
      const midY = box.top + box.height / 2;
      // A quick pointer may cross the head between two frames.
      const crossed = [event, ...(event.getCoalescedEvents?.() ?? [])].some(({ clientX, clientY }) =>
        Math.abs(clientX - midX) < 150 && Math.abs(clientY - midY) < 92 &&
        headTest.current(clientX, clientY) && bare(document.elementFromPoint(clientX, clientY)));
      if (!crossed) return;
      ask(false);
      if (!kept(x, y)) leave();
    }, { capture: true, passive: true, signal });
    document.documentElement.addEventListener("pointerleave", () => {
      pointer = null;
      declined = false;
      leave();
    }, { signal });

    // Withdraw without consuming keystrokes, editor contents or dropped files.
    for (const name of ["beforeinput", "input", "compositionstart", "dragenter", "dragstart"]) {
      window.addEventListener(name, dismiss, capture);
    }
    window.addEventListener("blur", close, { signal });
    document.addEventListener("visibilitychange", close, { signal });
    window.addEventListener("pointerdown", event => {
      tabbed = false;
      if (bubble.current?.contains(event.target as Node)) return;
      pointer = event.pointerType === "touch" ? null : { x: event.clientX, y: event.clientY };
      decline();
    }, capture);
    window.addEventListener("keydown", event => { tabbed = event.key === "Tab"; }, capture);
    // Also how an opening dialog announces itself.
    window.addEventListener("focusin", event => {
      // Focus that returns from a closed dialog is not a visit. Only Tab is.
      const visit = tabbed;
      tabbed = false;
      if (event.target === trigger) {
        if (visit && !asking && trigger.matches(":focus-visible")) ask(true);
      } else if (!bubble.current?.contains(event.target as Node)) dismiss();
    }, capture);
    window.addEventListener("keydown", event => {
      if (!asking || event.key !== "Escape" || event.defaultPrevented || isImeKeyboardEvent(event)) return;
      // This Escape answers the question. It must not reach a running job.
      event.preventDefault();
      decline();
    }, { signal });

    return () => {
      stay();
      listeners.abort();
    };
  }, [anchor, available]);

  // Portal to a sibling of the settings button, so that the question is a real button and tab stop.
  const host = anchor.current?.closest(".dokod-muse-avatar-wrap");
  if (!host) return null;
  return createPortal(
    <>
      <span role="status" className="sr-only">{open ? question : ""}</span>
      <div
        ref={bubble}
        className="dokod-doko-bubble"
        data-open={open}
        data-cat={cat}
        data-accepted={accepted && !open || undefined}
        onAnimationEnd={() => setAccepted(false)}
        aria-hidden={!open}
        inert={!open}
        role="group"
        aria-label="doko"
        onClick={event => event.stopPropagation()}
        onPointerDown={event => event.stopPropagation()}
        onFocus={event => event.stopPropagation()}
      >
        <Button
          type="button"
          size="sm"
          variant="ghost"
          // Leave the caret where the user was writing.
          onMouseDown={event => event.preventDefault()}
          onClick={() => {
            if (!open) return;
            setAccepted(true);
            onPlay();
          }}
        >
          <DokoAccent className="dokod-doko-bubble__accent" />
          <DokoPaw className="dokod-doko-bubble__paw" />
          <span className="dokod-doko-bubble__label">{question}</span>
        </Button>
      </div>
    </>,
    host,
  );
}
