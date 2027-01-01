import { Empty } from "@dokod/ui-system/components/empty";

export function CreditsEmptyBox({
  label,
  compact = false,
  busy,
}: {
  label: string;
  compact?: boolean;
  busy?: boolean;
}) {
  return (
    <Empty variant="boxed"
      className={compact ? "ac-credits-empty-box ac-credits-empty-box--compact" : "ac-credits-empty-box"}
      aria-busy={busy}
    >
      {label}
    </Empty>
  );
}
