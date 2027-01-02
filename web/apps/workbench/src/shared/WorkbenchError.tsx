import type { ReactNode } from "react";
import { Button } from "@dokod/ui-system/components/button";
import { CopyStateIcon } from "@dokod/ui-system/components/copy-feedback";
import {
  ErrorState,
  ErrorStateAction,
  type ErrorScene,
  type ErrorStateLayout,
} from "@dokod/ui-system/components/error-state";
import { Spinner } from "@dokod/ui-system/components/spinner";
import { CopyIcon, RefreshIcon } from "@dokod/ui-system/icons/system-icons";
import { useDokodI18n } from "../i18n";
import { describeErrorText, mergeErrorDetails } from "./errorText";
import { useCopyFeedback } from "./useCopyFeedback";

export { ErrorStateAction } from "@dokod/ui-system/components/error-state";

function CopyDetail({ text }: { text: string }) {
  const { t } = useDokodI18n();
  const { copied, copy } = useCopyFeedback();
  return (
    <Button
      type="button"
      variant="ghost"
      size="xs"
      onClick={(event) => void copy(text, { anchor: event.currentTarget })}
    >
      <CopyStateIcon copied={copied} idleIcon={<CopyIcon size={12} />} />
      {t("common.errorPage.copyDetails")}
    </Button>
  );
}

interface WorkbenchErrorProps {
  layout?: ErrorStateLayout;
  scene?: ErrorScene;
  /** What failed. Without it the first sentence of `message` is the title. */
  title?: string;
  /** The error as its service reports it. Technical text folds away on its own. */
  message?: string;
  /** What the surface still shows, such as the last result. */
  note?: string;
  /** Extra technical text that `message` does not carry. */
  detail?: string;
  onRetry?(): void;
  retryLabel?: string;
  /** A retry is under way: the button stays in place, disabled. */
  retrying?: boolean;
  retryDisabled?: boolean;
  retryTestId?: string;
  /** More `ErrorStateAction` buttons, after the retry. */
  children?: ReactNode;
  live?: "alert" | "status" | "off";
  id?: string;
  className?: string;
  testId?: string;
}

/** The one presentation for a failure in Workbench. Field validation stays with its field. */
export function WorkbenchError({
  layout,
  scene,
  title,
  message = "",
  note,
  detail = "",
  onRetry,
  retryLabel,
  retrying = false,
  retryDisabled = false,
  retryTestId,
  children,
  live,
  id,
  className,
  testId,
}: WorkbenchErrorProps) {
  const { t } = useDokodI18n();
  const text = describeErrorText(t(message), title);
  const technical = mergeErrorDetails(text.detail, detail);
  return (
    <ErrorState
      layout={layout}
      scene={scene}
      title={text.title || t("common.requestErrors.defaultFallback")}
      reason={note && text.reason ? <>{text.reason}<br />{note}</> : text.reason || note}
      detail={technical}
      detailLabels={{ show: t("common.errorPage.showDetails"), hide: t("common.errorPage.hideDetails") }}
      detailAction={technical ? <CopyDetail text={technical} /> : undefined}
      actions={
        onRetry || children ? (
          <>
            {onRetry ? (
              <ErrorStateAction
                disabled={retrying || retryDisabled}
                aria-busy={retrying || undefined}
                data-testid={retryTestId}
                onClick={onRetry}
              >
                {retrying ? <Spinner size={14} /> : <RefreshIcon size={14} aria-hidden />}
                {retryLabel ?? t("common.actions.retry")}
              </ErrorStateAction>
            ) : null}
            {children}
          </>
        ) : undefined
      }
      live={live}
      id={id}
      className={className}
      testId={testId}
    />
  );
}
