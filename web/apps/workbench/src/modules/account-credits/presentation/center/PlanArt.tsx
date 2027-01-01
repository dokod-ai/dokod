import { useId, useEffect, useRef } from "react";
import { usePrefersReducedMotion } from "@dokod/ui-system/motion";
import { Button } from "@dokod/ui-system/components/button";
import { useDokodI18n } from "../../../../i18n";

export function PlanSparkle() {
  return (
    <svg aria-hidden="true" width="15" height="15" viewBox="0 0 18 18" fill="currentColor">
      <path d="M7.4 1.5Q8 8 14 9Q8 10 7.4 16.5Q6.6 10 1 9Q6.6 8 7.4 1.5M14 0Q14.3 3.5 18 4Q14.3 4.5 14 8Q13.6 4.5 10 4Q13.6 3.5 14 0" />
    </svg>
  );
}

function catOutline(left = 0, right = 0) {
  return `M86 263Q86 237 101 201L${129 - 18 * left} ${98 + 12 * left}Q${137 - 21 * left} ${75 + 12 * left} ${153 - 14 * left} ${96 + 9 * left}
    L178 135Q185 149 195 147Q222 146 252 152Q268 157 280 148L${320 + 15 * right} ${107 + 11 * right}Q${337 + 21 * right} ${94 + 14 * right} ${340 + 17 * right} ${126 + 13 * right}
    L343 188C344 219 356 235 355 268Q354 320 297 359L293 385H148L144 355Q88 318 86 263Z`;
}

function smile(k = 0) {
  return `M140 292C149 ${261 + 32 * k} 176 ${263 + 31 * k} 184 294M251 304C263 ${272 + 30 * k} 287 ${272 + 29 * k} 296 301`;
}

function animatePath(path: SVGPathElement, duration: number, draw: (progress: number) => string) {
  const start = performance.now();
  function tick(now: number) {
    const t = Math.min(1, Math.max(0, (now - start) / duration));
    path.setAttribute("d", draw(t));
    if (t < 1) frame = requestAnimationFrame(tick);
  }
  let frame = requestAnimationFrame(tick);
  return () => {
    cancelAnimationFrame(frame);
    path.setAttribute("d", draw(0));
  };
}

/** Keep the paws still on the rim while doko ducks behind it. */
export function PlusCat() {
  const { t } = useDokodI18n();
  const clip = useId();
  const reducedMotion = usePrefersReducedMotion();
  const drawing = useRef<SVGSVGElement>(null);
  useEffect(() => {
    if (!drawing.current || reducedMotion) return;
    const svg = drawing.current;
    const cat = svg.closest("button")!;
    const head = svg.querySelector<SVGGElement>(".ac-cat-head")!;
    const turn = svg.querySelector<SVGGElement>(".ac-cat-turn")!;
    const look = svg.querySelector<SVGGElement>(".ac-cat-look")!;
    const eyes = svg.querySelector<SVGPathElement>(".ac-cat-eyes")!;
    const outline = head.querySelector("path")!;
    let blinkTimer = 0, pause = 0, relax = 0, nextReaction = 0;
    let watching = false, side = 1, anchorX = 0, anchorY = 0;
    let visible = false;
    let stopEar: (() => void) | undefined;
    let stopBlink: (() => void) | undefined;
    let nod: Animation | undefined;

    function flick(direction: number) {
      stopEar?.();
      stopEar = animatePath(outline, 335, t => {
        const k = t < .38 ? Math.sin(Math.PI * t / .38) ** 2 : -.28 * Math.sin(Math.PI * (t - .38) / .62) ** 2;
        return direction < 0 ? catOutline(k, 0) : catOutline(0, k);
      });
    }

    function blink() {
      stopBlink?.();
      stopBlink = animatePath(eyes, 195, t =>
        smile(t < .36 ? Math.sin(t / .36 * Math.PI / 2) : Math.cos((t - .36) / .64 * Math.PI / 2) ** 2)
      );
    }

    function idle() {
      clearTimeout(blinkTimer);
      if (!visible || document.hidden) return;
      blinkTimer = window.setTimeout(() => {
        if (performance.now() > nextReaction) blink();
        idle();
      }, 3900 + Math.random() * 5200);
    }

    function straighten() {
      clearTimeout(pause);
      clearTimeout(relax);
      turn.style.transform = "";
    }

    function away() {
      straighten();
      watching = false;
      head.style.transform = "";
      look.style.transform = "";
    }

    function follow(event: PointerEvent) {
      if (event.pointerType !== "mouse" || !visible) return;
      const r = svg.getBoundingClientRect();
      const x = event.clientX - r.left - r.width / 2;
      const y = event.clientY - r.top - r.height * .69;
      const distance = Math.hypot(x, y);
      const reach = Math.max(134, r.width * 2.2);
      if (distance >= reach) {
        if (watching) away();
        return;
      }
      const weight = Math.min(1, (reach - distance) / (reach * .46));
      const scale = weight / Math.max(r.width * .49, distance);
      const dx = x * scale;
      const dy = y * scale;
      look.style.transform = `translate(${dx * 18}px,${dy * 12}px)`;
      head.style.transform = `translate(${dx * 12}px,${dy * 9 - weight * 6}px) rotate(${dx * 3.4}deg)`;
      if (watching && Math.hypot(event.clientX - anchorX, event.clientY - anchorY) < 6) return;
      anchorX = event.clientX;
      anchorY = event.clientY;
      watching = true;
      straighten();
      if (distance > r.width * .92 || performance.now() < nextReaction) return;
      const direction = Math.abs(x) < 8 ? -side : Math.sign(x);
      pause = window.setTimeout(() => {
        side = direction;
        turn.style.transform = `rotate(${side * 8}deg)`;
        flick(side);
        nextReaction = performance.now() + 2350;
        relax = window.setTimeout(straighten, 1050);
      }, 370);
    }

    function greet() {
      straighten();
      side *= -1;
      nod?.cancel();
      nod = svg.querySelector(".ac-cat-nod")!.animate([
        { transform: "none" },
        { transform: "translateY(23px)", offset: .21 },
        { transform: `translateY(-10px) rotate(${side * 9}deg)`, offset: .54 },
        { transform: `translateY(-7px) rotate(${side * 7}deg)`, offset: .72 },
        { transform: "none" },
      ], { duration: 790, easing: "cubic-bezier(.25, .6, .35, 1)" });
      blink();
      flick(side);
      nextReaction = performance.now() + 1700;
    }

    function stop() {
      away();
      clearTimeout(blinkTimer);
      stopEar?.();
      stopBlink?.();
      nod?.cancel();
    }

    function sync() {
      if (visible && !document.hidden) idle();
      else stop();
    }
    const observer = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      sync();
    });
    observer.observe(svg);
    const events = new AbortController();
    const options = { signal: events.signal, passive: true };
    window.addEventListener("pointermove", follow, options);
    document.documentElement.addEventListener("pointerleave", away, options);
    window.addEventListener("blur", away, options);
    document.addEventListener("scroll", away, { ...options, capture: true });
    document.addEventListener("visibilitychange", sync, options);
    cat.addEventListener("click", greet, options);
    return () => {
      events.abort();
      observer.disconnect();
      stop();
    };
  }, [reducedMotion]);
  return (
    <Button
      variant="ghost"
      className="ac-plus-cat"
      disabled={reducedMotion}
      aria-label={t("accountCenter.greet")}
    >
      <svg ref={drawing} viewBox="0 0 440 408" aria-hidden="true" strokeWidth="8.4">
        <clipPath id={clip}>
          <path d="M0 0H440V310H404A184 67 0 0 1 36 310H0Z" />
        </clipPath>
        <ellipse cx="220" cy="310" rx="201" ry="81" className="ac-cat-rim" />
        <ellipse cx="220" cy="310" rx="184" ry="65" className="ac-cat-hole" stroke="none" />
        <g clipPath={`url(#${clip})`}>
          <g className="ac-cat-nod">
            <g className="ac-cat-turn">
              <g className="ac-cat-head">
                <path d={catOutline()} />
                <g className="ac-cat-look">
                  <path className="ac-cat-eyes" d={smile()} fill="none" strokeWidth="17" strokeLinecap="round" />
                </g>
              </g>
            </g>
          </g>
        </g>
        {[124, 316].map(x => (
          <g key={x} transform={`translate(${x} 358)`}>
            <rect x="-28" y="-25" width="56" height="53" rx="26" />
            <path d="M-10 7v14M10 7v14" strokeWidth="4" strokeLinecap="round" className="ac-cat-toes" />
          </g>
        ))}
      </svg>
    </Button>
  );
}
