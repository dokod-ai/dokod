import { BareIconButton } from "@dokod/ui-system/components/bare-icon-button";
import { CopyStateIcon } from "@dokod/ui-system/components/copy-feedback";
import { OverflowTooltip } from "@dokod/ui-system/components/tooltip";
import {
  CheckIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  CopyIcon,
  WrapTextIcon,
} from "@dokod/ui-system/icons/system-icons";
import { useDokodI18n } from "../../../i18n";
import { QuickTooltip } from "../../../shared/QuickTooltip";
import {
  localGitChangeStatusCode,
  type LocalGitFileEntry,
} from "../domain/local-git-diff";
import { compactDirectoryPath, FileStatusBadge } from "./LocalGitFileList";

/** Header above one file's diff in the local branch Diff drawer: path, line counts, wrap, copy path and file stepper. */
export function LocalGitDiffPaneHeader({
  activeFile,
  activeFileParts,
  activeFileStats,
  activePathCopied,
  wrapped,
  setWrapped,
  navigableFiles,
  activeFileIndex,
  handleCopyFilePath,
  stepFile,
}: {
  readonly activeFile: LocalGitFileEntry;
  readonly activeFileParts: { readonly directory: string; readonly fileName: string };
  readonly activeFileStats:
    | { readonly additions: number; readonly deletions: number }
    | undefined;
  readonly activePathCopied: boolean;
  readonly wrapped: boolean;
  readonly setWrapped: (update: (current: boolean) => boolean) => void;
  readonly navigableFiles: readonly LocalGitFileEntry[];
  readonly activeFileIndex: number;
  readonly handleCopyFilePath: (relativePath: string, anchor: HTMLElement | null) => void;
  readonly stepFile: (delta: -1 | 1) => void;
}) {
  const { t } = useDokodI18n();

  return (
    <div className="dokod-git-diff-header">
      <OverflowTooltip
        label={
          activeFile.previousRelativePath
            ? `${activeFile.previousRelativePath} → ${activeFile.relativePath}`
            : activeFile.relativePath
        }
        targetSelector=".dokod-git-diff-path"
        alwaysShow={
          Boolean(activeFile.previousRelativePath) ||
          (Boolean(activeFileParts.directory) &&
            compactDirectoryPath(activeFileParts.directory, 32) !== activeFileParts.directory)
        }
      >
        <div className="dokod-git-diff-file-identity">
        <FileStatusBadge
          code={localGitChangeStatusCode(activeFile.change)}
          label={t(
            `assistant.localGitDiff.fileStatus.${localGitChangeStatusCode(activeFile.change)}`,
          )}
        />
        <div className="dokod-git-diff-path-stack">
          <span className="dokod-git-diff-path">
            {activeFileParts.directory ? (
              <>
                <span className="dokod-git-diff-path-dir">
                  {compactDirectoryPath(activeFileParts.directory, 32)}
                </span>
                <span className="dokod-git-diff-path-sep" aria-hidden="true">
                  /
                </span>
              </>
            ) : null}
            <span className="dokod-git-diff-path-name">
              {activeFileParts.fileName}
            </span>
          </span>
          {activeFile.previousRelativePath ? (
            <span className="dokod-git-diff-renamed">
              {t("assistant.localGitDiff.renamedFrom", {
                previousPath: activeFile.previousRelativePath,
              })}
            </span>
          ) : null}
        </div>
        </div>
      </OverflowTooltip>

      <div className="dokod-git-diff-header-actions">
        {activeFileStats ? (
          <span className="dokod-git-diff-file-stats">
            <span className="dokod-git-stat-add">
              +{activeFileStats.additions}
            </span>
            <span className="dokod-git-stat-del">
              -{activeFileStats.deletions}
            </span>
          </span>
        ) : null}
        <QuickTooltip
          label={t(
            wrapped
              ? "common.chat.markdown.unwrapCode"
              : "common.chat.markdown.wrapCode",
          )}
        >
          <BareIconButton
            size="sm"
            className="dokod-git-diff-wrap-btn"
            aria-label={t(
              wrapped
                ? "common.chat.markdown.unwrapCode"
                : "common.chat.markdown.wrapCode",
            )}
            aria-pressed={wrapped}
            title=""
            onClick={() => setWrapped((current) => !current)}
          >
            <WrapTextIcon aria-hidden size={13} />
          </BareIconButton>
        </QuickTooltip>
        <QuickTooltip
          label={
            activePathCopied
              ? t("assistant.localGitDiff.pathCopied")
              : t("assistant.localGitDiff.copyPath")
          }
        >
          <BareIconButton
            size="sm"
            aria-label={t("assistant.localGitDiff.copyPath")}
            title=""
            className={
              activePathCopied
                ? "text-[var(--status-success-strong)]"
                : undefined
            }
            onClick={(event) =>
              handleCopyFilePath(activeFile.relativePath, event.currentTarget)
            }
          >
            <CopyStateIcon
              copied={activePathCopied}
              idleIcon={<CopyIcon aria-hidden size={13} />}
              copiedIcon={<CheckIcon aria-hidden size={13} />}
            />
          </BareIconButton>
        </QuickTooltip>
        {navigableFiles.length > 1 ||
        (activeFileIndex < 0 && navigableFiles.length > 0) ? (
          <>
            <span
              aria-hidden
              className="mx-0.5 h-3.5 w-px bg-[var(--border-1)]"
            />
            <div className="dokod-git-file-stepper">
              {activeFileIndex >= 0 ? (
                <span className="dokod-git-file-position">
                  {`${activeFileIndex + 1} / ${navigableFiles.length}`}
                </span>
              ) : null}
              <QuickTooltip label={t("assistant.localGitDiff.previousFile")}>
                <BareIconButton
                  size="sm"
                  aria-label={t("assistant.localGitDiff.previousFile")}
                  title=""
                  disabled={
                    navigableFiles.length === 0 ||
                    (activeFileIndex >= 0 && activeFileIndex <= 0)
                  }
                  onClick={() => stepFile(-1)}
                >
                  <ChevronUpIcon aria-hidden size={13.5} />
                </BareIconButton>
              </QuickTooltip>
              <QuickTooltip label={t("assistant.localGitDiff.nextFile")}>
                <BareIconButton
                  size="sm"
                  aria-label={t("assistant.localGitDiff.nextFile")}
                  title=""
                  disabled={
                    navigableFiles.length === 0 ||
                    (activeFileIndex >= 0 &&
                      activeFileIndex >= navigableFiles.length - 1)
                  }
                  onClick={() => stepFile(1)}
                >
                  <ChevronDownIcon aria-hidden size={13.5} />
                </BareIconButton>
              </QuickTooltip>
            </div>
          </>
        ) : null}
      </div>
    </div>
  );
}
