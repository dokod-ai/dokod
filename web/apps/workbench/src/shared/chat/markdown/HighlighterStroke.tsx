import { memo, useMemo, type CSSProperties } from "react";
import { buildHighlighterStrokeGeometry, type ChoiceHighlightLine } from "../choiceQuoteHighlight";

/** One line of a quote, painted over with a marker. */
export const HighlighterStroke = memo(function HighlighterStroke({
  line,
  idPrefix,
  animate,
}: {
  line: ChoiceHighlightLine;
  idPrefix: string;
  animate: boolean;
}) {
  const geometry = useMemo(
    () => buildHighlighterStrokeGeometry(line.width, line.height, line.seed),
    [line.height, line.seed, line.width],
  );
  const fibersId = `${idPrefix}-f`;
  const poolsId = `${idPrefix}-p`;
  const dryId = `${idPrefix}-d`;
  const leftPoolStop = Math.min(0.28, 10 / Math.max(12, line.width));
  const rightPoolStop = Math.max(0.72, 1 - 8 / Math.max(12, line.width));

  return (
    <span
      className="chat-choice-highlight-stroke"
      data-animate={animate ? "true" : undefined}
      style={
        {
          left: `${line.x}px`,
          top: `${line.y}px`,
          width: `${line.width}px`,
          height: `${line.height}px`,
          "--choice-highlight-delay": `${line.delayMs}ms`,
        } as CSSProperties
      }
    >
      <svg
        className="chat-choice-highlight-svg"
        width={line.width}
        height={line.height}
        viewBox={`0 0 ${line.width} ${line.height}`}
        aria-hidden="true"
      >
        <defs>
          <linearGradient id={fibersId} x1="0" y1="0" x2="0" y2="1">
            {geometry.fibers.map((stop, idx) => (
              <stop
                key={idx}
                className="chat-choice-highlight-fiber-stop"
                offset={stop.offset}
                stopOpacity={stop.opacity}
              />
            ))}
          </linearGradient>
          <linearGradient
            id={poolsId}
            x1="0"
            y1="0"
            x2={line.width}
            y2="0"
            gradientUnits="userSpaceOnUse"
          >
            <stop className="chat-choice-highlight-pool-stop" offset={0} stopOpacity={0.34} />
            <stop className="chat-choice-highlight-pool-stop" offset={leftPoolStop} stopOpacity={0} />
            <stop className="chat-choice-highlight-pool-stop" offset={rightPoolStop} stopOpacity={0} />
            <stop className="chat-choice-highlight-pool-stop" offset={1} stopOpacity={0.36} />
          </linearGradient>
          <mask
            id={dryId}
            x={-6}
            y={-6}
            width={line.width + 12}
            height={line.height + 12}
            maskUnits="userSpaceOnUse"
          >
            <rect
              className="chat-choice-highlight-mask-base"
              x={-6}
              y={-6}
              width={line.width + 12}
              height={line.height + 12}
            />
            {geometry.dry.map((d, idx) => (
              <path key={idx} className="chat-choice-highlight-dry" d={d} />
            ))}
          </mask>
        </defs>
        <g mask={`url(#${dryId})`}>
          <path d={geometry.first} fill={`url(#${fibersId})`} />
          <path className="chat-choice-highlight-second" d={geometry.second} />
          <path d={geometry.first} fill={`url(#${poolsId})`} />
          <path className="chat-choice-highlight-edge" d={geometry.first} />
        </g>
        {geometry.bristles.map((d, idx) => (
          <path key={idx} className="chat-choice-highlight-bristle" d={d} />
        ))}
      </svg>
    </span>
  );
});
