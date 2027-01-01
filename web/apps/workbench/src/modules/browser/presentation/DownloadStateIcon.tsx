import {
  DownloadIcon,
  FailedLinedIcon,
  SuccessLinedIcon,
  WarningLinedIcon,
} from "@dokod/ui-system/icons/system-icons";

import { downloadPercent } from "../application/downloads";
import type { DesktopBrowserDownload } from "../contract";

const icons = {
  saving: { Icon: DownloadIcon, tone: "" },
  saved: { Icon: SuccessLinedIcon, tone: "text-[var(--status-success-strong)]" },
  failed: { Icon: WarningLinedIcon, tone: "text-[var(--state-danger)]" },
  cancelled: { Icon: FailedLinedIcon, tone: "" },
} as const;

/** How a download goes. In a tab button the progress is a ring. */
export function DownloadStateIcon({
  download,
  size,
  ring = false,
}: {
  readonly download: DesktopBrowserDownload;
  readonly size: number;
  readonly ring?: boolean;
}) {
  const percent = downloadPercent(download);
  if (ring && download.state === "saving" && percent !== null) {
    return (
      <svg
        aria-hidden
        viewBox="0 0 14 14"
        width={size}
        height={size}
        fill="none"
        strokeWidth={2}
        className="shrink-0 -rotate-90"
      >
        <circle cx="7" cy="7" r="5.5" className="stroke-[var(--border-2)]" />
        <circle
          cx="7"
          cy="7"
          r="5.5"
          pathLength={100}
          strokeDasharray={`${percent} 100`}
          className="stroke-[var(--brand-primary)]"
        />
      </svg>
    );
  }
  const { Icon, tone } = icons[download.state];
  return <Icon aria-hidden size={size} className={`shrink-0 ${tone}`} />;
}
