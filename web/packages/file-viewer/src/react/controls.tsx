import { Input } from "@dokod/ui-system/components/input";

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
