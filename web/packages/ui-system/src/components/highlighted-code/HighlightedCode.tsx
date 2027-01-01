import {
  Fragment,
  memo,
  Suspense,
  use,
  useDeferredValue,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type HTMLAttributes,
  type JSX
} from "react";
import { cn } from "../../lib/utils";
import { Children, isValidElement, type ReactNode } from "react";

function textFromReactNode(node: ReactNode): string {
  if (typeof node === "string") return node;
  if (typeof node === "number") return String(node);
  if (node == null || typeof node === "boolean") return "";
  return Children.toArray(node)
    .map((child) =>
      isValidElement<{ children?: ReactNode }>(child)
        ? textFromReactNode(child.props.children)
        : typeof child === "string" || typeof child === "number"
          ? String(child)
          : ""
    )
    .join("");
}

const tokenStyleCache = new Map<string, CSSProperties>();

function getTokenStyle(light: string, dark: string): CSSProperties {
  const key = `${light}|${dark}`;
  let cached = tokenStyleCache.get(key);
  if (!cached) {
    cached = {
      "--dokod-code-token-light": light,
      "--dokod-code-token-dark": dark
    } as CSSProperties;
    tokenStyleCache.set(key, cached);
  }
  return cached;
}
import {
  codeHighlight,
  codeLanguage,
  peekCachedHighlight
} from "./codeHighlighter";

export type HighlightedCodeProps = HTMLAttributes<HTMLElement> & {
  /** react-markdown hands the AST node through; it is not ours to render. */
  node?: unknown;
  /** When true, avoids polluting the settled highlight LRU with partial streamed prefixes. */
  streaming?: boolean;
};

/**
 * Colour arrives late and quietly.
 *
 * The code surface stays mounted while highlights resolve. A deferred highlight
 * colours only the prefix still shared by the current text; the new suffix is
 * visible immediately. React can skip intermediate highlights without removing
 * existing colour or displaying text from a previous revision.
 */
const DIFF_MARKER = /^([+-])(?!\1\1)/;

function diffKind(line: string): "added" | "removed" | null {
  const marker = DIFF_MARKER.exec(line);
  if (!marker) return null;
  return marker[1] === "+" ? "added" : "removed";
}

function lineEndOffset(source: string, start: number): number {
  const lf = source.indexOf("\n", start);
  const cr = source.indexOf("\r", start);
  return Math.min(lf < 0 ? source.length : lf, cr < 0 ? source.length : cr);
}

const STREAMING_HIGHLIGHT_INTERVAL_MS = 160;

export const HighlightedCode = memo(function HighlightedCode({
  node: _node,
  streaming = false,
  children,
  className,
  ...props
}: HighlightedCodeProps): JSX.Element {
  const streamKey = useId();
  const language = codeLanguage(
    /(?:^|\s)language-([\w+#-]+)/.exec(className ?? "")?.[1]
  );
  const currentSource = language ? textFromReactNode(children) : "";
  const latestSourceRef = useRef(currentSource);
  latestSourceRef.current = currentSource;
  const [throttledSource, setThrottledSource] = useState(currentSource);
  const lastUpdatedAtRef = useRef(0);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (!streaming || !language || !currentSource) {
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      lastUpdatedAtRef.current = performance.now();
      setThrottledSource(currentSource);
      return;
    }
    const now = performance.now();
    const elapsed = now - lastUpdatedAtRef.current;
    if (elapsed >= STREAMING_HIGHLIGHT_INTERVAL_MS) {
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      lastUpdatedAtRef.current = now;
      setThrottledSource(currentSource);
      return;
    }
    if (timerRef.current === null) {
      const remaining = Math.max(0, STREAMING_HIGHLIGHT_INTERVAL_MS - elapsed);
      timerRef.current = setTimeout(() => {
        timerRef.current = null;
        lastUpdatedAtRef.current = performance.now();
        setThrottledSource(latestSourceRef.current);
      }, remaining);
    }
  }, [currentSource, language, streaming]);

  useEffect(
    () => () => {
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    },
    []
  );

  const highlightSource = streaming ? throttledSource : currentSource;
  const request = useMemo(
    () => ({ source: highlightSource, language }),
    [highlightSource, language]
  );
  const deferred = useDeferredValue(request);
  return (
    <code
      {...props}
      className={cn(className, language && "dokod-code")}
      data-dokod-code-language={language ?? undefined}
    >
      {language && currentSource ? (
        <Suspense fallback={children}>
          <HighlightedLines
            deferred={deferred}
            language={language}
            source={currentSource}
            streaming={streaming}
            streamKey={streamKey}
          />
        </Suspense>
      ) : (
        children
      )}
    </code>
  );
});

/**
 * The block's highlight for `use()`. A cached one is marked settled so it is
 * read without suspending. `use()` still has to run for it: the highlight can
 * reach the cache while its first render is suspended, and a replay that skips
 * `use()` makes the next Hook throw React error #467. The replay reads the
 * promise it suspended on, so callers check the cache again when that one was
 * cancelled.
 */
function readableHighlight(...args: Parameters<typeof codeHighlight>) {
  const highlight = codeHighlight(...args);
  const value = peekCachedHighlight(args[0], args[1]);
  return value
    ? Object.assign(highlight, { status: "fulfilled" as const, value })
    : highlight;
}

function HighlightedLines({
  deferred,
  language,
  source,
  streaming,
  streamKey
}: {
  readonly deferred: {
    readonly source: string;
    readonly language: string | null;
  };
  readonly language: string;
  readonly source: string;
  readonly streaming: boolean;
  readonly streamKey: string;
}): ReactNode {
  const lines =
    deferred.language === language
      ? (use(
          readableHighlight(deferred.source, language, { streaming, streamKey })
        ) ?? peekCachedHighlight(deferred.source, language))
      : null;
  const positionedLines = useMemo(() => {
    if (!lines) return null;
    let sourceOffset = 0;
    return lines.map((line) => {
      const offset = sourceOffset;
      const length = line.reduce(
        (acc, token) => acc + token.content.length,
        0
      );
      sourceOffset += length;
      if (deferred.source[sourceOffset] === "\r") sourceOffset += 1;
      if (deferred.source[sourceOffset] === "\n") sourceOffset += 1;
      return { line, offset, length, nextOffset: sourceOffset };
    });
  }, [lines, deferred.source]);
  if (!positionedLines) return source;
  // Markdown adds a terminal newline even to a partially streamed code line.
  // Keep only matching characters, including when that newline is replaced.
  let prefixLength = 0;
  while (
    prefixLength < source.length &&
    prefixLength < deferred.source.length &&
    source[prefixLength] === deferred.source[prefixLength]
  ) {
    prefixLength += 1;
  }
  const continuesLine =
    prefixLength > 0 && !/[\r\n]/.test(source[prefixLength - 1]!);
  const continuationEnd = continuesLine
    ? lineEndOffset(source, prefixLength)
    : prefixLength;
  return (
    <>
      {positionedLines.map(({ line, offset, length, nextOffset }) => {
        if (offset >= prefixLength) return null;
        let tokenOffset = offset;
        const kind =
          language === "diff"
            ? diffKind(source.slice(offset, lineEndOffset(source, offset)))
            : null;
        return (
          <Fragment key={offset}>
            <span className="dokod-code__line" data-diff={kind ?? undefined}>
              {line.map((token, tokenIndex) => {
                const offset = tokenOffset;
                tokenOffset += token.content.length;
                const content = token.content.slice(
                  0,
                  Math.max(0, prefixLength - offset)
                );
                if (!content) return null;
                // The +/- is what a reader who cannot separate the two tints
                // goes by, so it is a mark of its own rather than a tinted
                // first character.
                const isMarker = kind !== null && tokenIndex === 0;
                const sign = isMarker ? content.slice(0, 1) : "";
                const rest = isMarker ? content.slice(1) : content;
                const style = getTokenStyle(token.light, token.dark);
                if (!sign) {
                  return (
                    <span
                      key={offset}
                      className="dokod-code__token"
                      style={style}
                    >
                      {rest}
                    </span>
                  );
                }
                return (
                  <span key={offset}>
                    <span className="dokod-code__sign" style={style}>
                      {sign}
                    </span>
                    <span className="dokod-code__token" style={style}>
                      {rest}
                    </span>
                  </span>
                );
              })}
              {continuesLine && prefixLength <= offset + length
                ? source.slice(prefixLength, continuationEnd)
                : null}
            </span>
            {source.slice(offset + length, Math.min(nextOffset, prefixLength))}
          </Fragment>
        );
      })}
      {source.slice(continuationEnd)}
    </>
  );
}
