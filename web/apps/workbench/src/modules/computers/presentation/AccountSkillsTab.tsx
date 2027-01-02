import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type DragEvent,
  type Ref,
} from "react";
import { useSnapshot } from "valtio";
import { Badge } from "@dokod/ui-system/components/badge";
import { BareIconButton } from "@dokod/ui-system/components/bare-icon-button";
import { Button } from "@dokod/ui-system/components/button";
import { Checkbox } from "@dokod/ui-system/components/checkbox";
import { ConfirmationDialog } from "@dokod/ui-system/components/confirmation-dialog";
import {
  Drawer,
  DrawerClose,
  DrawerContent,
  DrawerDescription,
  DrawerHeader,
  DrawerTitle,
} from "@dokod/ui-system/components/drawer";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@dokod/ui-system/components/dropdown-menu";
import { Empty } from "@dokod/ui-system/components/empty";
import { SearchInput } from "@dokod/ui-system/components/search-input";
import { Spinner } from "@dokod/ui-system/components/spinner";
import { Switch } from "@dokod/ui-system/components/switch";
import { OverflowTooltip } from "@dokod/ui-system/components/tooltip";
import { UnderlineTabs } from "@dokod/ui-system/components/underline-tabs";
import { SparklesLinedIcon } from "@dokod/ui-system/icons/linear-icons";
import {
  CheckIcon,
  ChevronDownIcon,
  CollapseLinedIcon,
  DeleteIcon,
  EyeIcon,
  FileArchiveIcon,
  FolderOpenLinedIcon,
  MoreHorizontalIcon,
  SendToChatLinedIcon,
  UploadIcon,
} from "@dokod/ui-system/icons/system-icons";
import type { AccountSkills } from "../contract";
import { useDokodI18n } from "../../../i18n";
import { isSkillSlugChar } from "../../../shared/chat/skillChipCatalog";
import { isWorkflowSkill } from "../../../shared/chat/workflowSkill";
import { PanelLoadingSkeleton } from "../../../shared/LoadingSkeleton";
import { QuickTooltip } from "../../../shared/QuickTooltip";
import { useDelayedLoading } from "../../../shared/useDelayedLoading";
import { usePaneVisibility } from "../../../shared/useVisibleSnapshot";
import { RIGHT_PANEL_TIERS } from "../../../shared/companionLayoutGeometry";
import { ResizableDrawerHandle, useResizableDrawerWidth } from "../../../shared/ResizableDrawerHandle";
import { ConnectorGlyph } from "./connectors/ConnectorRowShell";

const MAX_DROPPED_SKILL_FILES = 2048;

interface WebkitEntryBase {
  readonly isFile: boolean;
  readonly isDirectory: boolean;
  readonly name: string;
}

interface WebkitFileEntry extends WebkitEntryBase {
  readonly isFile: true;
  file(
    successCallback: (file: File) => void,
    errorCallback?: (error: DOMException) => void,
  ): void;
}

interface WebkitDirectoryReader {
  readEntries(
    successCallback: (entries: WebkitEntry[]) => void,
    errorCallback?: (error: DOMException) => void,
  ): void;
}

interface WebkitDirectoryEntry extends WebkitEntryBase {
  readonly isDirectory: true;
  createReader(): WebkitDirectoryReader;
}

type WebkitEntry = WebkitFileEntry | WebkitDirectoryEntry | WebkitEntryBase;

type DataTransferItemWithEntry = DataTransferItem & {
  webkitGetAsEntry?: () => WebkitEntry | null;
};

function snapshotDroppedEntries(dataTransfer: DataTransfer): WebkitEntry[] {
  const entries: WebkitEntry[] = [];
  for (const item of Array.from(dataTransfer.items ?? [])) {
    if (item.kind !== "file") continue;
    const entry = (item as DataTransferItemWithEntry).webkitGetAsEntry?.();
    if (entry) entries.push(entry);
  }
  return entries;
}

function withRelativePath(file: File, relativePath: string): File {
  if (!relativePath || file.webkitRelativePath === relativePath) return file;
  try {
    Object.defineProperty(file, "webkitRelativePath", {
      value: relativePath,
      configurable: true,
    });
    if (file.webkitRelativePath === relativePath) return file;
  } catch {
    // Fall back to wrapping the Blob in a fresh File instance.
  }
  const cloned = new File([file], file.name, {
    type: file.type,
    lastModified: file.lastModified,
  });
  Object.defineProperty(cloned, "webkitRelativePath", {
    value: relativePath,
    configurable: true,
  });
  return cloned;
}

function readFileFromEntry(entry: WebkitFileEntry): Promise<File> {
  return new Promise<File>((resolve, reject) => {
    entry.file(resolve, reject);
  });
}

async function readAllDirectoryEntries(dirEntry: WebkitDirectoryEntry): Promise<WebkitEntry[]> {
  const reader = dirEntry.createReader();
  const all: WebkitEntry[] = [];
  while (true) {
    const batch = await new Promise<WebkitEntry[]>((resolve, reject) => {
      reader.readEntries(resolve, reject);
    });
    if (batch.length === 0) break;
    all.push(...batch);
    if (all.length >= MAX_DROPPED_SKILL_FILES) break;
  }
  return all;
}

async function resolveDroppedSkillFiles(
  rootEntries: readonly WebkitEntry[],
  fallbackFiles: readonly File[],
): Promise<File[]> {
  if (!rootEntries.some((entry) => entry.isDirectory)) {
    return [...fallbackFiles];
  }
  const collected: File[] = [];
  const walk = async (entry: WebkitEntry, prefix: string): Promise<void> => {
    if (collected.length >= MAX_DROPPED_SKILL_FILES) return;
    if (entry.name === ".DS_Store" || entry.name === "__MACOSX") return;
    if (entry.isFile && "file" in entry) {
      const raw = await readFileFromEntry(entry);
      const relativePath = prefix ? `${prefix}/${entry.name}` : "";
      collected.push(relativePath ? withRelativePath(raw, relativePath) : raw);
      return;
    }
    if (entry.isDirectory && "createReader" in entry) {
      const nextPrefix = prefix ? `${prefix}/${entry.name}` : entry.name;
      const children = await readAllDirectoryEntries(entry);
      for (const child of children) {
        if (collected.length >= MAX_DROPPED_SKILL_FILES) break;
        await walk(child, nextPrefix);
      }
    }
  };
  try {
    for (const root of rootEntries) {
      if (collected.length >= MAX_DROPPED_SKILL_FILES) break;
      await walk(root, "");
    }
  } catch {
    if (collected.length === 0) return [...fallbackFiles];
  }
  return collected.length > 0 ? collected : [...fallbackFiles];
}

export function AccountSkillsTab({
  service,
  searchInputRef,
  onAskAssistant,
}: {
  service: AccountSkills;
  searchInputRef?: Ref<HTMLInputElement>;
  onAskAssistant?: (prompt: string, target?: "main") => void;
}) {
  const { t } = useDokodI18n();
  const state = useSnapshot(service.store);
  const visible = usePaneVisibility();
  const [view, setView] = useState<"mine" | "market">("mine");
  const [query, setQuery] = useState("");
  const searchPlaceholder = t("computers.skills.tab.searchPlaceholder");
  const [draggingFiles, setDraggingFiles] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<{
    id: string;
    name: string;
    requestId: number;
  } | null>(null);
  const deleteRequestIdRef = useRef(0);
  const detailDrawerId = useId();
  const detailDrawerSize = useResizableDrawerWidth({
    storageKey: RIGHT_PANEL_TIERS.conversation.storageKey,
    defaultWidth: RIGHT_PANEL_TIERS.conversation.overlayDefaultWidth,
    minWidth: RIGHT_PANEL_TIERS.conversation.minWidth,
  });
  const deletingTarget = deleteTarget !== null && state.deleting.includes(deleteTarget.id);
  const dragDepthRef = useRef(0);
  const zipRef = useRef<HTMLInputElement>(null);
  const folderRef = useRef<HTMLInputElement>(null);

  const resetDrag = useCallback(() => {
    dragDepthRef.current = 0;
    setDraggingFiles(false);
  }, []);

  useEffect(() => {
    service.open();
  }, [service]);

  // The page always opens on My Skills.
  useEffect(() => {
    if (!visible) setView("mine");
  }, [visible]);

  useEffect(() => {
    if (view === "market") void service.openMarket();
  }, [service, view]);

  useEffect(() => {
    if (state.busy) resetDrag();
  }, [resetDrag, state.busy]);

  useEffect(() => {
    const handleReset = () => resetDrag();
    window.addEventListener("blur", handleReset);
    window.addEventListener("drop", handleReset);
    window.addEventListener("dragend", handleReset);
    return () => {
      window.removeEventListener("blur", handleReset);
      window.removeEventListener("drop", handleReset);
      window.removeEventListener("dragend", handleReset);
    };
  }, [resetDrag]);

  const inspect = (files: FileList | null) => {
    if (files && files.length > 0) void service.inspect(Array.from(files));
  };

  const allowFileDrop = (event: DragEvent<HTMLDivElement>) => {
    if (!event.dataTransfer.types.includes("Files")) return false;
    event.preventDefault();
    event.dataTransfer.dropEffect = state.busy ? "none" : "copy";
    return true;
  };

  const q = query.trim().toLowerCase();
  const skills = useMemo(
    () => state.skills.filter((item) => !isWorkflowSkill(item)),
    [state.skills],
  );
  const visibleSkills = useMemo(() => {
    if (!q) return skills;
    return skills.filter(
      (item) =>
        item.name.toLowerCase().includes(q) ||
        item.dir.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q),
    );
  }, [skills, q]);

  const pendingSelectedCount = state.imports.filter(
    (row) => row.selected && row.state !== "succeeded",
  ).length;
  const listLoading = state.phase === "idle" || state.phase === "loading";
  const showListLoading = useDelayedLoading(listLoading, 120);
  // The market needs the account list to tell what is installed, so a failed
  // read always shows there, even after another action cleared its message.
  const marketListError =
    state.phase === "error" ? state.error || t("common.requestErrors.defaultFallback") : "";
  const listError = view === "mine" ? state.error : marketListError;
  const detailLoading =
    state.detail.skillId !== "" &&
    state.detail.phase === "loading" &&
    !state.detail.data;
  const showDetailLoading = useDelayedLoading(detailLoading, 120);
  const selectedSkillSummary = state.detail.skillId
    ? state.skills.find((item) => item.id === state.detail.skillId)
    : undefined;
  const detailTitle =
    state.detail.data?.skill.name ||
    selectedSkillSummary?.name ||
    t("computers.skills.tab.detailTitleFallback");

  return (
    <div
      className="relative flex min-h-[260px] flex-1 flex-col gap-4"
      onDragEnter={(event) => {
        if (!allowFileDrop(event)) return;
        dragDepthRef.current += 1;
        if (!state.busy) setDraggingFiles(true);
      }}
      onDragOver={allowFileDrop}
      onDragLeave={() => {
        if (dragDepthRef.current > 0) dragDepthRef.current -= 1;
        if (dragDepthRef.current === 0) resetDrag();
      }}
      onDragEnd={resetDrag}
      onDrop={(event) => {
        resetDrag();
        if (!allowFileDrop(event) || state.busy) return;
        setView("mine");
        const fallbackFiles = Array.from(event.dataTransfer.files ?? []);
        const rootEntries = snapshotDroppedEntries(event.dataTransfer);
        void resolveDroppedSkillFiles(rootEntries, fallbackFiles).then((files) => {
          if (files.length > 0) {
            void service.inspect(files);
          }
        });
      }}
    >
      {draggingFiles && !state.busy ? (
        <div
          role="status"
          className="pointer-events-none absolute inset-0 z-40 grid place-items-center rounded-[var(--radius-card)] border-2 border-dashed border-[var(--accent)] bg-[color-mix(in_srgb,var(--accent-bg)_76%,transparent)] backdrop-blur-[2px]"
        >
          <div className="flex flex-col items-center gap-2 rounded-[var(--radius-card)] border border-[var(--border-1)] bg-[var(--background-fronted)] px-6 py-5 text-center shadow-[var(--shadow-panel)]">
            <span
              aria-hidden="true"
              className="grid size-10 place-items-center rounded-[var(--radius-control)] bg-[var(--accent-bg)] text-[var(--accent)]"
            >
              <UploadIcon size={20} />
            </span>
            <p className="m-0 type-small-strong text-[var(--text-primary)]">
              {t("drive.drop.releaseTitle")}
            </p>
            <p className="m-0 type-meta text-[var(--text-secondary)]">
              {t("computers.skills.tab.importZip")} / {t("computers.skills.tab.importFolder")}
            </p>
          </div>
        </div>
      ) : null}
      {listError ? (
        <div role="alert" className="flex items-center gap-2 type-small text-[var(--state-danger)]">
          <span>{listError}</span>
          <Button variant="ghost" size="xs" onClick={() => service.open({ force: true })}>
            {t("common.actions.retry")}
          </Button>
        </div>
      ) : null}

      <div className="flex min-h-8 flex-wrap items-center justify-between gap-3">
        <UnderlineTabs
          ariaLabel={t("computers.connectors.extensions.skillsTab")}
          scrollLeftLabel={t("common.actions.scrollLeft")}
          scrollRightLabel={t("common.actions.scrollRight")}
          className="max-w-full border-b-0 px-0"
          value={view}
          tabs={[
            {
              value: "mine",
              label: t("computers.skills.tab.mySkillsHeading"),
              count: skills.length,
            },
            { value: "market", label: t("computers.skills.market.heading") },
          ]}
          onValueChange={setView}
        />

        {view === "mine" ? (
        <div className="flex min-w-0 flex-auto flex-wrap items-center justify-end gap-2">
          <div className="relative min-w-[180px] max-w-[var(--page-search-width,240px)] flex-1">
            <SearchInput
              ref={searchInputRef}
              className="text-ellipsis placeholder-shown:pr-3 focus:text-clip focus:placeholder:text-transparent"
              containerClassName="peer"
              value={query}
              onValueChange={setQuery}
              placeholder={searchPlaceholder}
              aria-label={t("computers.skills.tab.searchAria")}
              clearLabel={t("computers.connectors.extensions.clearSearchAria")}
            />
            {/* Chromium clips native placeholders while focused, including after clearing. */}
            <span
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 hidden content-center truncate border border-transparent pr-3 pl-8 type-small text-[var(--text-placeholder)] peer-has-[:focus:placeholder-shown]:block"
            >
              {searchPlaceholder}
            </span>
          </div>
          {onAskAssistant ? (
            <Button
              type="button"
              variant="outline"
              size="default"
              onClick={() => onAskAssistant(t("computers.ux.askAssistantPrompt"))}
            >
              <SparklesLinedIcon aria-hidden size={14} />
              <span>{t("computers.ux.askAssistantToCreate")}</span>
            </Button>
          ) : null}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                type="button"
                variant="default"
                size="default"
                disabled={state.busy}
              >
                <UploadIcon aria-hidden size={14} />
                <span>{t("computers.skills.tab.importButton")}</span>
                <ChevronDownIcon aria-hidden size={13} />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-36">
              <DropdownMenuItem onSelect={() => zipRef.current?.click()}>
                <FileArchiveIcon aria-hidden size={15} className="text-[var(--text-secondary)]" />
                <span>{t("computers.skills.tab.importZip")}</span>
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => folderRef.current?.click()}>
                <FolderOpenLinedIcon aria-hidden size={15} className="text-[var(--text-secondary)]" />
                <span>{t("computers.skills.tab.importFolder")}</span>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
        ) : null}
        <input
          ref={zipRef}
          type="file"
          accept=".zip"
          multiple
          hidden
          aria-label={t("computers.skills.tab.selectZipAria")}
          onChange={(event) => {
            inspect(event.target.files);
            event.target.value = "";
          }}
        />
        <input
          ref={folderRef}
          type="file"
          multiple
          hidden
          {...{ webkitdirectory: "" }}
          aria-label={t("computers.skills.tab.selectFolderAria")}
          onChange={(event) => {
            inspect(event.target.files);
            event.target.value = "";
          }}
        />
      </div>

      {view === "mine" && state.imports.length > 0 ? (
        <section
          aria-label={t("computers.skills.tab.pendingImportsHeading")}
          className="dokod-redbox-card flex flex-col gap-3 p-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 sm:flex-nowrap">
            <h2 className="m-0 min-w-0 flex-1 type-small-strong text-[var(--text-primary)]">
              {t("computers.skills.tab.pendingImportsHeading")}
            </h2>
            <div className="flex shrink-0 items-center gap-2">
              <Button
                variant="ghost"
                size="sm"
                disabled={state.busy}
                onClick={() => service.clearImports()}
              >
                {t("common.actions.cancel")}
              </Button>
              <Button
                variant="default"
                size="sm"
                disabled={state.busy || pendingSelectedCount === 0}
                onClick={() => void service.importSelected()}
              >
                <UploadIcon aria-hidden size={14} />
                {state.busy
                  ? t("computers.skills.tab.importing")
                  : t("computers.skills.tab.confirmImport")}
              </Button>
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[360px] text-left type-small">
              <thead>
                <tr className="border-b border-[var(--border-1)] text-[var(--text-tertiary)]">
                  <th className="py-2 font-medium">{t("computers.skills.tab.colDirectory")}</th>
                  <th className="py-2 font-medium">{t("computers.skills.tab.colStatus")}</th>
                </tr>
              </thead>
              <tbody>
                {state.imports.map((row) => (
                  <tr
                    key={row.id}
                    className="border-t border-[var(--border-1)] first:border-t-0"
                  >
                    <td className="py-2.5">
                      <label className="flex items-center gap-2">
                        <Checkbox
                          checked={row.selected}
                          disabled={state.busy || row.state === "succeeded"}
                          onCheckedChange={(checked) =>
                            service.selectImport(row.id, checked === true)
                          }
                        />
                        <span className="font-mono text-[13px]">{row.name}</span>
                      </label>
                    </td>
                    <td className="py-2.5 type-meta text-[var(--text-secondary)]">
                      {row.error ||
                        {
                          ready: t("computers.skills.tab.importStateReady"),
                          uploading: t("computers.skills.tab.importStateUploading"),
                          succeeded: t("computers.skills.tab.importStateSucceeded"),
                          failed: t("computers.skills.tab.importStateFailed"),
                        }[row.state]}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}

      {view === "market" ? (
        <SkillMarket
          service={service}
          market={state.market}
          accountSkills={state.skills}
          accountLoading={listLoading}
          accountReady={state.phase === "ready"}
        />
      ) : (
      <section aria-label={t("computers.skills.tab.mySkillsHeading")} className="flex flex-col">
        {listLoading ? (
          showListLoading ? (
            <PanelLoadingSkeleton label={t("computers.skills.tab.loadingSkills")} rows={3} />
          ) : null
        ) : visibleSkills.length === 0 ? (
          <Empty variant="boxed" className="dokod-page-empty">
            <p className="m-0 type-small-strong text-[var(--text-primary)]">
              {q
                ? t("computers.skills.tab.noMatchingSkills")
                : t("computers.skills.tab.noSkillsYet")}
            </p>
            {!q ? (
              <div className="flex flex-wrap items-center justify-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={state.busy}
                  onClick={() => zipRef.current?.click()}
                >
                  <UploadIcon aria-hidden size={14} />
                  <span>{t("computers.skills.tab.importZip")}</span>
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setView("market")}
                >
                  {t("computers.skills.market.goTo")}
                </Button>
              </div>
            ) : null}
          </Empty>
        ) : (
          <ul className="dokod-connector-grid m-0 grid list-none grid-cols-1 gap-[var(--grid-gutter,16px)] p-0 md:grid-cols-12">
            {visibleSkills.map((skill) => {
              const deleting = state.deleting.includes(skill.id);
              const labelId = `account-skill-${skill.id}`;
              return (
                <li
                  key={skill.id}
                  className="dokod-connector-row flex min-h-[76px] items-center justify-between gap-3.5 rounded-[var(--radius-card)] border border-[var(--border-1)] bg-[var(--card)] p-4 md:col-span-6"
                >
                  <button
                    type="button"
                    disabled={deleting}
                    aria-labelledby={labelId}
                    onPointerEnter={() => service.preloadDetail(skill.id)}
                    onFocus={() => service.preloadDetail(skill.id)}
                    onClick={() => service.openDetail(skill.id)}
                    className="group/skill-open flex min-w-0 flex-1 cursor-pointer items-center gap-3.5 rounded-[var(--radius-control)] border-0 bg-transparent p-0 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--border-focus)] focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    <ConnectorGlyph name={skill.name} iconUrl="" />
                    <span className="min-w-0 flex-1">
                      <span className="flex min-w-0 items-center gap-1.5">
                        <OverflowTooltip label={skill.name}>
                          <span
                            id={labelId}
                            className="min-w-0 truncate type-small-strong text-[var(--text-primary)] group-hover/skill-open:underline group-hover/skill-open:underline-offset-2"
                          >
                            {skill.name}
                          </span>
                        </OverflowTooltip>
                        {skill.marketSkillId ? (
                          <Badge>{t("computers.skills.market.badge")}</Badge>
                        ) : null}
                        {skill.dir !== skill.name ? (
                          // Gives way before the name does.
                          <Badge variant="outline" className="min-w-12 shrink-[999] font-mono">
                            <span className="min-w-0 truncate">{skill.dir}</span>
                          </Badge>
                        ) : null}
                      </span>
                      <span className="mt-1 block truncate type-meta text-[var(--text-secondary)]">
                        {skill.description}
                      </span>
                    </span>
                  </button>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <Switch
                      size="compact"
                      aria-labelledby={labelId}
                      checked={skill.enabled}
                      disabled={deleting}
                      onCheckedChange={(checked) => void service.setEnabled(skill.id, checked)}
                    />
                    <DropdownMenu modal={false}>
                      <DropdownMenuTrigger asChild>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          disabled={deleting}
                          aria-label={t("computers.skills.tab.moreActionsAria", {
                            name: skill.name,
                          })}
                        >
                          {deleting ? (
                            <Spinner size={14} />
                          ) : (
                            <MoreHorizontalIcon aria-hidden size={15} />
                          )}
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end" mobilePresentation="anchored" className="w-max min-w-[144px] whitespace-nowrap">
                        <DropdownMenuItem
                          disabled={deleting}
                          onSelect={() => service.openDetail(skill.id)}
                        >
                          <EyeIcon aria-hidden size={14} />
                          <span>{t("computers.skills.tab.view")}</span>
                        </DropdownMenuItem>
                        {onAskAssistant ? (
                          <DropdownMenuItem
                            disabled={deleting}
                            onSelect={() => {
                              // Only simple directory names are recognized as slash chips.
                              const reference = Array.from(skill.dir).every(isSkillSlugChar)
                                ? `/${skill.dir}`
                                : skill.dir;
                              onAskAssistant(`${reference} (skill_id=${skill.id}) ${t("computers.skills.tab.editPrompt")}`, "main");
                            }}
                          >
                            <SendToChatLinedIcon aria-hidden size={14} />
                            <span>{t("computers.skills.tab.askDoko")}</span>
                          </DropdownMenuItem>
                        ) : null}
                        <DropdownMenuSeparator />
                        <DropdownMenuItem
                          variant="destructive"
                          disabled={deleting}
                          onSelect={() =>
                            setDeleteTarget({
                              id: skill.id,
                              name: skill.name,
                              requestId: ++deleteRequestIdRef.current,
                            })
                          }
                        >
                          <DeleteIcon aria-hidden size={14} />
                          <span>{t("common.actions.delete")}</span>
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>
      )}

      <ConfirmationDialog
        open={deleteTarget !== null}
        onOpenChange={(open) => {
          if (!open && !deletingTarget) setDeleteTarget(null);
        }}
        title={
          deleteTarget
            ? t("computers.skills.tab.deleteConfirmTitle", { name: deleteTarget.name })
            : ""
        }
        description={t("computers.skills.tab.deleteConfirmDesc")}
        cancelLabel={t("common.actions.cancel")}
        confirmLabel={
          deletingTarget ? t("common.actions.deleting") : t("common.actions.delete")
        }
        confirmBusy={deletingTarget}
        tone="destructive"
        onConfirm={() => {
          if (!deleteTarget) return;
          const { id: targetId, requestId } = deleteTarget;
          void service.remove(targetId).then(() => {
            setDeleteTarget((current) =>
              current &&
              current.id === targetId &&
              current.requestId === requestId
                ? null
                : current,
            );
          });
        }}
      />

      <Drawer
        modal={false}
        handleOnly
        direction="right"
        open={state.detail.skillId !== ""}
        onOpenChange={(open) => {
          if (!open) service.closeDetail();
        }}
      >
        <DrawerContent
          ref={detailDrawerSize.drawerRef}
          id={detailDrawerId}
          withOverlay={false}
          className="dokod-detail-drawer"
          style={{ "--drawer-width": `${detailDrawerSize.width}px` } as CSSProperties}
        >
          <ResizableDrawerHandle
            label={detailTitle}
            controls={detailDrawerId}
            resizing={detailDrawerSize.resizing}
            width={detailDrawerSize.width}
            minWidth={detailDrawerSize.minWidth}
            maxWidth={detailDrawerSize.maxWidth}
            onToggle={() => service.closeDetail()}
            onDragCollapse={() => {
              detailDrawerSize.onResizeCancel();
              service.closeDetail();
            }}
            onResizeStart={detailDrawerSize.onResizeStart}
            onResize={detailDrawerSize.onResize}
            onResizeEnd={detailDrawerSize.onResizeEnd}
            onResetWidth={detailDrawerSize.onResetWidth}
          />
          <DrawerHeader className="dokod-detail-drawer__header">
            <div className="min-w-0">
              <DrawerTitle className="truncate type-body-strong">
                {detailTitle}
              </DrawerTitle>
              <DrawerDescription className="mt-0.5 flex items-center gap-1.5 type-meta tabular-nums text-[var(--text-tertiary)] [overflow-wrap:anywhere]">
                {state.detail.data ? (
                  t("computers.skills.tab.detailMeta", {
                    dir: state.detail.data.skill.dir,
                    count: state.detail.data.files.length,
                  })
                ) : showDetailLoading ? (
                  <>
                    <Spinner size={12} />
                    <span>{t("common.status.loading")}</span>
                  </>
                ) : null}
              </DrawerDescription>
            </div>
            <QuickTooltip label={t("common.actions.collapse")}>
              <DrawerClose asChild>
                <BareIconButton
                  aria-label={t("common.actions.collapse")}
                  title=""
                >
                  <CollapseLinedIcon aria-hidden size={15} />
                </BareIconButton>
              </DrawerClose>
            </QuickTooltip>
          </DrawerHeader>
          <div className="dokod-detail-drawer__body">
            {state.detail.phase === "loading" ? (
              showDetailLoading ? (
                <PanelLoadingSkeleton label={t("computers.skills.tab.loadingDetail")} rows={4} />
              ) : null
            ) : state.detail.phase === "error" ? (
              <p role="alert" className="m-0 type-small text-[var(--state-danger)]">
                {state.detail.error}
              </p>
            ) : state.detail.data ? (
              <div className="flex flex-col gap-3">
                {state.detail.data.files.length > 1 ? (
                  <div className="flex flex-wrap gap-1.5">
                    {state.detail.data.files.map((file) => (
                      <Badge key={file} variant="outline" className="h-auto min-h-5 max-w-full whitespace-normal [overflow-wrap:anywhere]">
                        {file}
                      </Badge>
                    ))}
                  </div>
                ) : null}
                <pre className="m-0 overflow-auto rounded-lg border border-[var(--border-1)] bg-[var(--background-fronted)] p-3 font-mono text-[12px] leading-relaxed whitespace-pre-wrap text-[var(--text-primary)]">
                  {state.detail.data.content}
                </pre>
              </div>
            ) : null}
          </div>
        </DrawerContent>
      </Drawer>
    </div>
  );
}

function SkillMarket({
  service,
  market,
  accountSkills,
  accountLoading,
  accountReady,
}: {
  service: AccountSkills;
  market: AccountSkills["store"]["market"];
  accountSkills: AccountSkills["store"]["skills"];
  accountLoading: boolean;
  accountReady: boolean;
}) {
  const { t } = useDokodI18n();
  const idPrefix = useId();
  const skills = useMemo(
    () => market.skills.filter((item) => !isWorkflowSkill(item)),
    [market.skills],
  );
  const installedIds = useMemo(
    () => new Set(accountSkills.map((item) => item.marketSkillId)),
    [accountSkills],
  );
  // Which rows are installed comes from the account list.
  const loading = accountLoading || market.phase === "idle" || market.phase === "loading";
  const showLoading = useDelayedLoading(loading, 120);

  return (
    <section aria-label={t("computers.skills.market.heading")} className="flex flex-col gap-4">
      {market.error ? (
        <div role="alert" className="flex items-center gap-2 type-small text-[var(--state-danger)]">
          <span>{market.error}</span>
          <Button variant="ghost" size="xs" onClick={() => void service.openMarket()}>
            {t("common.actions.retry")}
          </Button>
        </div>
      ) : null}
      {loading ? (
        showLoading ? (
          <PanelLoadingSkeleton label={t("computers.skills.market.loading")} rows={3} />
        ) : null
      ) : skills.length === 0 ? (
        market.phase === "ready" ? (
          <Empty variant="boxed" className="dokod-page-empty">
            <p className="m-0 type-small-strong text-[var(--text-primary)]">
              {t("computers.skills.market.empty")}
            </p>
          </Empty>
        ) : null
      ) : (
        <ul className="dokod-connector-grid m-0 grid list-none grid-cols-1 gap-[var(--grid-gutter,16px)] p-0 md:grid-cols-12">
          {skills.map((skill) => {
            const labelId = `${idPrefix}-name-${skill.id}`;
            const actionId = `${idPrefix}-action-${skill.id}`;
            const installed = installedIds.has(skill.id);
            const installing = !installed && market.installing.includes(skill.id);
            const error = installed ? undefined : market.installErrors[skill.id];
            return (
              <li
                key={skill.id}
                className="dokod-connector-row flex min-h-[76px] items-center justify-between gap-3.5 rounded-[var(--radius-card)] border border-[var(--border-1)] bg-[var(--card)] p-4 md:col-span-6"
              >
                <ConnectorGlyph name={skill.name} iconUrl="" />
                <div className="min-w-0 flex-1">
                  <OverflowTooltip label={skill.name}>
                    <span
                      id={labelId}
                      className="block truncate type-small-strong text-[var(--text-primary)]"
                    >
                      {skill.name}
                    </span>
                  </OverflowTooltip>
                  {error ? (
                    <p role="alert" className="m-0 mt-1 type-meta text-[var(--state-danger)] [overflow-wrap:anywhere]">
                      {error}
                    </p>
                  ) : (
                    <p className="m-0 mt-1 truncate type-meta text-[var(--text-secondary)]">
                      {skill.description}
                    </p>
                  )}
                </div>
                <Button
                  id={actionId}
                  type="button"
                  variant="outline"
                  size="sm"
                  className="shrink-0"
                  aria-labelledby={`${actionId} ${labelId}`}
                  disabled={!accountReady || installed || installing}
                  onClick={() => void service.installFromMarket(skill.id)}
                >
                  {installed ? (
                    <CheckIcon aria-hidden size={14} />
                  ) : installing ? (
                    <Spinner size={14} />
                  ) : null}
                  {installed
                    ? t("computers.skills.market.installed")
                    : installing
                      ? t("computers.skills.market.installing")
                      : t("computers.skills.market.install")}
                </Button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
