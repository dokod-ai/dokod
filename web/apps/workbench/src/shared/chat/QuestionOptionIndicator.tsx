import { SendLinedIcon } from "@dokod/ui-system/icons/system-icons";
import { prefersReducedMotion } from "@dokod/ui-system/motion";

/** The ring before an option that answers on click; pointing at the option turns it into a paper plane. */
export function QuestionOptionIndicator() {
  return (
    <span className="dokod-inline-card__indicator dokod-question-card__send" aria-hidden>
      <SendLinedIcon size={16} />
    </span>
  );
}

/**
 * Sends the paper plane of the picked `option` off. The answer does not wait for it: the plane is
 * a copy on the page, since the option itself goes away as soon as it is picked.
 */
export function flyOptionPlane(option: HTMLElement): void {
  const icon = option.querySelector(".dokod-question-card__send > svg");
  if (!icon?.parentElement || typeof icon.animate !== "function" || prefersReducedMotion()) return;
  const { left, top, width, height } = icon.parentElement.getBoundingClientRect();
  const plane = icon.cloneNode(true) as SVGElement;
  plane.classList.add("dokod-question-option-plane");
  plane.style.left = `${left + width / 2}px`;
  plane.style.top = `${top + height / 2}px`;
  document.body.append(plane);
  const flight = plane.animate(
    [
      { opacity: 1, transform: "none" },
      { opacity: 0, transform: "translate(26px, -26px) scale(0.7)" },
    ],
    { duration: 320, easing: "cubic-bezier(0.5, 0, 0.8, 0.4)" },
  );
  flight.onfinish = () => plane.remove();
}
