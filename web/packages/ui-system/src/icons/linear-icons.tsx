import {
  Calendar,
  ChevronRight,
  ClockPlus,
  Cpu,
  CreditCard,
  Gauge,
  KeyRound,
  MemoryStick,
  MousePointerClick,
  Palette,
  Pencil,
  Sparkles,
  Zap
} from "lucide-react";

import { createLineIcon } from "./lucide-glyph";

// Line icons that have no counterpart in system-icons; drawn with Lucide like
// the rest so stroke widths follow spec §6.1.
export const ChevronRightIcon = /*#__PURE__*/ createLineIcon(
  ChevronRight,
  "ChevronRightIcon",
  16
);
export const KeyLinedIcon = /*#__PURE__*/ createLineIcon(KeyRound, "KeyLinedIcon", 16);
export const CpuLinedIcon = /*#__PURE__*/ createLineIcon(Cpu, "CpuLinedIcon", 16);
export const MemoryStickLinedIcon = /*#__PURE__*/ createLineIcon(
  MemoryStick,
  "MemoryStickLinedIcon",
  16
);
export const MousePointerClickLinedIcon = /*#__PURE__*/ createLineIcon(
  MousePointerClick,
  "MousePointerClickLinedIcon",
  16
);
export const ClockPlusLinedIcon = /*#__PURE__*/ createLineIcon(
  ClockPlus,
  "ClockPlusLinedIcon",
  16
);
export const GaugeLinedIcon = /*#__PURE__*/ createLineIcon(Gauge, "GaugeLinedIcon", 16);

export const PencilLinedIcon = /*#__PURE__*/ createLineIcon(Pencil, "PencilLinedIcon", 16);
export const CalendarLinedIcon = /*#__PURE__*/ createLineIcon(
  Calendar,
  "CalendarLinedIcon",
  16
);
export const CreditCardLinedIcon = /*#__PURE__*/ createLineIcon(
  CreditCard,
  "CreditCardLinedIcon",
  16
);
export const PaletteLinedIcon = /*#__PURE__*/ createLineIcon(
  Palette,
  "PaletteLinedIcon",
  16
);
export const SparklesLinedIcon = /*#__PURE__*/ createLineIcon(
  Sparkles,
  "SparklesLinedIcon",
  16
);
export const ZapLinedIcon = /*#__PURE__*/ createLineIcon(Zap, "ZapLinedIcon", 16);
