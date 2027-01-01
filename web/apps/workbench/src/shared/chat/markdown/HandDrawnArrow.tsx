import { memo } from "react";
import type { HandDrawnArrowGeometry } from "../choiceQuoteHighlight";

export const HandDrawnArrow = memo(function HandDrawnArrow({
  geometry,
  animate,
}: {
  geometry: HandDrawnArrowGeometry;
  animate: boolean;
}) {
  return (
    <svg
      className="chat-choice-highlight-arrow-svg"
      data-animate={animate ? "true" : undefined}
      width="1"
      height="1"
      fill="none"
      stroke="currentColor"
      strokeWidth={geometry.strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path className="chat-choice-highlight-arrow-shaft" pathLength={1} d={geometry.shaft} />
      <path
        className="chat-choice-highlight-arrow-barb chat-choice-highlight-arrow-barb--first"
        pathLength={1}
        d={geometry.barbs[0]}
      />
      <path
        className="chat-choice-highlight-arrow-barb chat-choice-highlight-arrow-barb--second"
        pathLength={1}
        d={geometry.barbs[1]}
      />
    </svg>
  );
});
