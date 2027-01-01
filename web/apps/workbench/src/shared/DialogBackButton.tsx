import type { ComponentProps } from "react";
import { Button } from "@dokod/ui-system/components/button";
import { useDialogStep } from "@dokod/ui-system/components/dialog";

/**
 * The back control of a page inside a dialog: Escape goes back the same way before it closes the dialog.
 * `layered` is false when the dialog opened straight on this page, so Escape has nothing to go back to.
 * While `disabled`, Escape neither goes back nor closes the dialog.
 */
export function DialogBackButton({
  layered = true,
  disabled,
  onBack,
  ...props
}: Omit<ComponentProps<typeof Button>, "onClick" | "ref" | "type"> & {
  readonly layered?: boolean;
  readonly onBack: () => void;
}) {
  const ref = useDialogStep({
    active: layered,
    onBack: () => {
      if (!disabled) onBack();
    },
  });
  return <Button ref={ref} type="button" disabled={disabled} onClick={onBack} {...props} />;
}
