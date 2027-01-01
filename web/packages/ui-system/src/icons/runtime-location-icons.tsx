import { Cloud, createLucideIcon } from "lucide-react";

import { createLineIcon } from "./lucide-glyph";

// Where a runtime executes: a clean MacBook silhouette with its signature top
// notch for the local Mac, and a clean Lucide cloud outline for the cloud
// computer so both stay crisp and airy across 11px–22px sizes.
const LAPTOP_SCREEN = "M3.5 6a2 2 0 0 1 2-2h13a2 2 0 0 1 2 2v10.5h-17Z";
const LAPTOP_BASE =
  "M3.5 16.5l-1.1 2A1 1 0 0 0 3.28 20h17.44a1 1 0 0 0 .88-1.5l-1.1-2";
// Minimal MacBook top notch flush with the upper bezel; filled with currentColor
// and stroke-free so it stays crisp and airy at 11px–14px without darkening the screen.
const MACBOOK_NOTCH = "M9.2 4h5.6v1.35a.9.9 0 0 1-.9.9h-3.8a.9.9 0 0 1-.9-.9V4Z";

const LocalRuntimeGlyph = createLucideIcon("local-runtime", [
  ["path", { d: LAPTOP_SCREEN, key: "screen" }],
  ["path", { d: LAPTOP_BASE, key: "base" }],
  [
    "path",
    { d: MACBOOK_NOTCH, fill: "currentColor", stroke: "none", key: "notch" }
  ]
]);

export const LocalRuntimeLinedIcon = /*#__PURE__*/ createLineIcon(
  LocalRuntimeGlyph,
  "LocalRuntimeLinedIcon"
);

export const CloudRuntimeLinedIcon = /*#__PURE__*/ createLineIcon(
  Cloud,
  "CloudRuntimeLinedIcon"
);
