import { ThinkingIcon } from "@dokod/ui-system/icons/system-icons";
import openai from "./artwork/models/openai.svg";
import claude from "./artwork/models/claude-color.svg";
import deepseek from "./artwork/models/deepseek-color.svg";
import zhipu from "./artwork/models/zhipu-color.svg";
import gemini from "./artwork/models/gemini-color.svg";
import qwen from "./artwork/models/qwen-color.svg";
import moonshot from "./artwork/models/kimi-color.svg";
import moonshotDark from "./artwork/models/kimi-color-dark.svg";
import minimax from "./artwork/models/minimax-color.svg";
import hunyuan from "./artwork/models/hunyuan-color.svg";
import grok from "./artwork/models/grok.svg";
type ComposerModelBrand =
  | "openai"
  | "claude"
  | "deepseek"
  | "zhipu"
  | "gemini"
  | "qwen"
  | "moonshot"
  | "minimax"
  | "hunyuan"
  | "grok";

const brandPatterns: readonly [ComposerModelBrand, RegExp][] = [
  ["openai", /^(?:gpt|chatgpt|codex|o[134])(?:[-\s_.\d]|$)/i],
  ["claude", /^claude(?:[-\s_.\d]|$)/i],
  ["deepseek", /^deepseek(?:[-\s_.\d]|$)/i],
  ["zhipu", /^(?:glm|chatglm)(?:[-\s_.\d]|$)/i],
  ["gemini", /^(?:gemini(?:[-\s_.\d]|$)|orchestrator(?:\s*\((?:neon|carbon|argon|helium|hydrogen)\)|[-_](?:neon|carbon|argon|helium|hydrogen)(?:[-\s_.\d]|$)))/i],
  ["qwen", /^(?:qwen|qwq)(?:[-\s_.\d]|$)/i],
  ["moonshot", /^(?:kimi|moonshot)(?:[-\s_.\d]|$)/i],
  ["minimax", /^minimax(?:[-\s_.\d]|$)/i],
  ["hunyuan", /^(?:hunyuan|hy\d+)(?:[-\s_.\d]|$)/i],
  ["grok", /^grok(?:[-\s_.\d]|$)/i],
];

const claudeModelAliasPattern = /^(?:opus|fable|sonnet|haiku)(?:\[1m\])?$/i;

/** Presentation only: connection/channel names never determine a model's brand. */
function composerModelBrand(option: {
  value: string;
  label: string;
}): ComposerModelBrand | null {
  // dokod supplies an opaque model ID separately from its source ID.
  const modelId = option.value;
  // Claude model IDs use family aliases; display labels alone are ambiguous.
  if (claudeModelAliasPattern.test(modelId.trim().split("/").at(-1)!)) {
    return "claude";
  }
  for (const candidate of [modelId, option.label]) {
    const name = candidate.trim().split("/").at(-1)!;
    const brand = brandPatterns.find(([, pattern]) => pattern.test(name));
    if (brand) return brand[0];
  }
  return null;
}

const icons: Record<ComposerModelBrand, string> = {
  openai,
  claude,
  deepseek,
  zhipu,
  gemini,
  qwen,
  moonshot,
  minimax,
  hunyuan,
  grok,
};

export function ComposerModelBrandIcon({
  value,
  label,
  className = "size-4",
  fallback,
}: {
  value: string;
  label: string;
  className?: string;
  /** Shown for a model of no known brand, instead of the generic icon. */
  fallback?: React.JSX.Element;
}): React.JSX.Element {
  const brand = composerModelBrand({ value, label });
  // External SVG images cannot inherit the row's ink; monochrome marks use a mask.
  if (brand === "openai" || brand === "grok") {
    return (
      <span
        aria-hidden="true"
        className={`${className} shrink-0 bg-[var(--text-primary)] [mask-position:center] [mask-repeat:no-repeat] [mask-size:contain]`}
        style={{
          maskImage: `url("${icons[brand]}")`,
          WebkitMaskImage: `url("${icons[brand]}")`,
        }}
      />
    );
  }
  if (brand === "moonshot") {
    return (
      <>
        <img
          src={moonshot}
          alt=""
          aria-hidden="true"
          className={`${className} shrink-0 object-contain [html[data-theme=dark]_&]:hidden [@media(prefers-color-scheme:dark)]:[html:not([data-theme=light])_&]:hidden`}
        />
        <img
          src={moonshotDark}
          alt=""
          aria-hidden="true"
          className={`hidden ${className} shrink-0 object-contain [html[data-theme=dark]_&]:block [@media(prefers-color-scheme:dark)]:[html:not([data-theme=light])_&]:block`}
        />
      </>
    );
  }
  return brand ? (
    <img
      src={icons[brand]}
      alt=""
      aria-hidden="true"
      className={`${className} shrink-0 object-contain`}
    />
  ) : (
    fallback ?? (
      <ThinkingIcon
        aria-hidden
        className={`${className} shrink-0 text-[var(--dokod-purple)]`}
      />
    )
  );
}
