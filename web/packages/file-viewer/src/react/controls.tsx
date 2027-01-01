import { Input } from "@dokod/ui-system/components/input";
import { SegmentBar as UiSegmentBar } from "@dokod/ui-system/components/segment-bar";
import type { ReactNode } from "react";

/** The renderer supplies semantic modes; @dokod/ui-system owns their presentation. */
export function SegmentBar<T extends string>({
  segments,
  ...props
}: {
  segments: readonly { value: T; label: ReactNode; disabled?: boolean }[];
  value: T;
  onValueChange(value: T): void;
  ariaLabel?: string;
  className?: string;
  size?: "default" | "compact";
}) {
  return <UiSegmentBar {...props} segments={segments} />;
}

/** Keep native range semantics and shared tokens for continuous zoom scrubbers. */
export function Slider({
  value,
  onValueChange,
  ...props
}: {
  value: number[];
  onValueChange(value: number[]): void;
  min: number;
  max: number;
  step: number;
  disabled?: boolean;
  className?: string;
  "aria-label"?: string;
}) {
  return (
    <Input
      {...props}
      type="range"
      value={value[0]}
      onChange={(event) => onValueChange([event.currentTarget.valueAsNumber])}
    />
  );
}
