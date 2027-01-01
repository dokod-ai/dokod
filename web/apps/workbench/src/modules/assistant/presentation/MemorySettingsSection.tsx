import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useSnapshot } from "valtio";
import { useService } from "@dokod/infra/di";
import {
  MEMORY_USER_GENERAL_PATH,
  MEMORY_USER_PROFILE_PATH,
  type MemoryFileEntry,
} from "@dokod/sdk";
import { Button } from "@dokod/ui-system/components/button";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@dokod/ui-system/components/empty";
import { SettingRow } from "@dokod/ui-system/components/setting-row";
import { Skeleton } from "@dokod/ui-system/components/skeleton";
import { StatusBadge } from "@dokod/ui-system/components/status-badge";
import { OverflowTooltip } from "@dokod/ui-system/components/tooltip";
import { ChevronRightIcon } from "@dokod/ui-system/icons/linear-icons";
import {
  ArrowLeftIcon,
  ProjectLinedIcon,
  ThinkingIcon,
} from "@dokod/ui-system/icons/system-icons";
import { useDokodI18n } from "../../../i18n";
import { DialogBackButton } from "../../../shared/DialogBackButton";
import { IAssistantDocuments } from "../contract";
import {
  extractProjectKeyFromMemoryPath,
  groupProjectMemoryFiles,
  isHiddenMemoryPath,
  memoryEditScopeKey,
  splitOwnerAndDreamSections,
  type ProjectMemoryGroup,
} from "../domain/memoryTree";
import { MemoryEditComposer } from "./MemoryEditComposer";
import { MemoryReadOnlyView, type MemoryReadOnlySection } from "./MemoryReadOnlyView";
import { useMemoryEditRealtimeSync } from "./useMemoryEditRealtimeSync";

type MemoryDetailView =
  | { readonly kind: "list" }
  | { readonly kind: "personal" }
  | { readonly kind: "project"; readonly projectKey: string };

export interface MemorySettingsSectionProps {
  readonly initialPath?: string;
  readonly onConsumedInitialPath?: () => void;
  readonly onConfigureAssistant?: (path: string) => void;
}

function resolveInitialView(path: string): MemoryDetailView | null {
  if (!path || isHiddenMemoryPath(path)) return null;
  if (path === MEMORY_USER_PROFILE_PATH || path === MEMORY_USER_GENERAL_PATH) {
    return { kind: "personal" };
  }
  const projectKey = extractProjectKeyFromMemoryPath(path);
  if (projectKey) {
    return { kind: "project", projectKey };
  }
  return null;
}

function hasMemoryDocumentContent(...rawDocs: readonly string[]): boolean {
  return rawDocs.some((raw) => {
    if (!raw) return false;
    const split = splitOwnerAndDreamSections(raw);
    return split.ownerContent.length > 0 || split.dreamContent.length > 0;
  });
}

function hasManifestContent(files: readonly MemoryFileEntry[], path: string): boolean {
  return files.some((entry) => entry.path === path && entry.size > 0);
}

function MemoryDetailHeader({
  backLabel,
  onBack,
}: {
  readonly backLabel: string;
  readonly onBack: () => void;
}) {
  return (
    <div className="dokod-memory-detail-header">
      <DialogBackButton
        variant="ghost"
        size="sm"
        className="-ml-2 gap-1.5 px-2"
        onBack={onBack}
        data-testid="memory-detail-back"
      >
        <ArrowLeftIcon aria-hidden size={15} />
        {backLabel}
      </DialogBackButton>
    </div>
  );
}

function MemoryHeroCard({
  icon,
  title,
  description,
  updating,
  updatingLabel,
  showNotSet,
  notSetLabel,
  onClick,
  testId,
}: {
  readonly icon: ReactNode;
  readonly title: string;
  readonly description: string;
  readonly updating: boolean;
  readonly updatingLabel: string;
  readonly showNotSet: boolean;
  readonly notSetLabel: string;
  readonly onClick: () => void;
  readonly testId: string;
}) {
  return (
    <button
      type="button"
      className="dokod-memory-hero-card"
      onClick={onClick}
      data-testid={testId}
    >
      <span className="dokod-memory-hero-icon" aria-hidden="true">
        {icon}
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="break-words text-[14px] font-semibold leading-[20px] tracking-[-0.01em] text-[var(--text-primary)]">
          {title}
        </span>
        <span className="break-words text-[12.5px] leading-[18px] text-[var(--text-secondary)]">
          {description}
        </span>
      </span>
      <span className="flex shrink-0 items-center gap-2">
        {updating ? (
          <StatusBadge tone="running" size="sm" label={updatingLabel} />
        ) : showNotSet ? (
          <span
            className="whitespace-nowrap text-[11.5px] text-[var(--text-tertiary)]"
            data-testid={`${testId}-not-set`}
          >
            {notSetLabel}
          </span>
        ) : null}
        <ChevronRightIcon aria-hidden size={14} className="dokod-memory-card-chevron shrink-0" />
      </span>
    </button>
  );
}

function ProjectListSkeleton() {
  return (
    <div
      className="dokod-settings-card divide-y divide-[var(--surface-divider)]"
      aria-busy="true"
    >
      {[0, 1].map((row) => (
        <div key={row} className="flex items-center justify-between gap-4 px-5 py-3.5">
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <Skeleton className="size-8 shrink-0 rounded-[var(--radius-input)]" />
            <div className="flex min-w-0 flex-1 flex-col gap-1.5">
              <Skeleton className="h-3.5 w-32 rounded-[5px]" />
              <Skeleton className="h-3 w-48 rounded-[5px]" />
            </div>
          </div>
          <Skeleton className="h-3.5 w-12 shrink-0 rounded-[5px]" />
        </div>
      ))}
    </div>
  );
}

export function MemorySettingsSection({
  initialPath,
  onConsumedInitialPath,
  onConfigureAssistant,
}: MemorySettingsSectionProps) {
  const { t } = useDokodI18n();
  const documents = useService(IAssistantDocuments);
  const state = useSnapshot(documents.store);
  const [view, setView] = useState<MemoryDetailView>({ kind: "list" });

  useMemoryEditRealtimeSync(documents);

  useEffect(() => {
    if (!documents.store.memoryFilesLoaded && !documents.store.memoryFilesLoading) {
      void documents.refreshMemoryFiles();
    }
  }, [documents]);

  useEffect(() => {
    if (!initialPath) return;
    const resolved = resolveInitialView(initialPath);
    if (resolved) {
      setView(resolved);
    }
    onConsumedInitialPath?.();
  }, [initialPath, onConsumedInitialPath]);

  const projectGroups = useMemo(
    () => groupProjectMemoryFiles(state.memoryFiles),
    [state.memoryFiles],
  );

  // Derive a value-stable key of paths for the active detail view so refreshing
  // the memory file list does not redundantly re-fetch unchanged detail files.
  const activeDetailPathsKey = useMemo(() => {
    if (view.kind === "personal") {
      return `${MEMORY_USER_PROFILE_PATH}\n${MEMORY_USER_GENERAL_PATH}`;
    }
    if (view.kind === "project") {
      const group = projectGroups.find((g) => g.projectKey === view.projectKey);
      const paths =
        group && group.files.length > 0
          ? group.files.map((f) => f.path)
          : [`projects/${view.projectKey}/PROJECT.md`];
      return paths.join("\n");
    }
    return "";
  }, [projectGroups, view]);

  // Load files for the active detail view on enter (or when a project's file set changes).
  useEffect(() => {
    if (!activeDetailPathsKey) return;
    void documents.ensureMemoryFiles(activeDetailPathsKey.split("\n"));
  }, [activeDetailPathsKey, documents]);

  if (view.kind === "personal") {
    const scopeKey = memoryEditScopeKey("personal");
    const profileDraft = state.fileDrafts[MEMORY_USER_PROFILE_PATH];
    const generalDraft = state.fileDrafts[MEMORY_USER_GENERAL_PATH];
    const loading =
      Boolean(profileDraft?.loading && !profileDraft.base) ||
      Boolean(generalDraft?.loading && !generalDraft.base);
    const sections: MemoryReadOnlySection[] = [
      {
        id: MEMORY_USER_PROFILE_PATH,
        content: profileDraft?.base?.content ?? state.drafts.user.base?.content ?? "",
        splitDreamMarker: true,
      },
      {
        id: MEMORY_USER_GENERAL_PATH,
        content: generalDraft?.base?.content ?? "",
      },
    ];

    return (
      <div className="flex min-h-0 flex-1 flex-col" data-testid="memory-detail-personal">
        <MemoryDetailHeader
          backLabel={t("assistant.documents.edit.backToMemory")}
          onBack={() => setView({ kind: "list" })}
        />

        <div className="dokod-memory-detail-scroll flex flex-col gap-4">
          <MemoryReadOnlyView
            framed
            sections={sections}
            loading={loading && !sections.some(section => section.content)}
            emptyTitle={t("assistant.documents.edit.emptyPersonalTitle")}
            emptyDescription={t("assistant.documents.edit.emptyPersonalDescription")}
            emptyIcon={<ThinkingIcon aria-hidden size={17} />}
            emptyVariant="boxed"
            ownerSectionLabel={t("assistant.documents.edit.ownerSectionLabel")}
            dreamSectionLabel={t("assistant.documents.edit.dreamSectionLabel")}
            ownerCollapseLabels={{
              expand: t("assistant.documents.edit.expandOwnerSection"),
              collapse: t("common.actions.collapse"),
            }}
            testId="memory-readonly-personal"
          />
        </div>

        <div className="dokod-memory-detail-footer">
          <MemoryEditComposer
            scopeKey={scopeKey}
            borderless
            placeholder={t("assistant.documents.edit.placeholders.personal")}
            activeEdit={state.activeEdits[scopeKey]}
            error={state.editErrors[scopeKey]}
            errorCode={state.editErrorCodes[scopeKey]}
            notice={state.editNotices[scopeKey]}
            canUndo={Boolean(state.lastUndoableRevision[scopeKey])}
            undoing={state.undoingScope === scopeKey}
            lastSubmitted={state.lastSubmittedInstruction[scopeKey]}
            onSubmit={async (instruction) => {
              const job = await documents.submitMemoryEdit("personal", instruction);
              return job !== null;
            }}
            onUndo={async () => {
              await documents.undoScopeEdit("personal");
            }}
            onConfigureAssistant={onConfigureAssistant && (() => onConfigureAssistant(MEMORY_USER_PROFILE_PATH))}
            testId="memory-composer-personal"
          />
        </div>
      </div>
    );
  }

  if (view.kind === "project") {
    const scopeKey = memoryEditScopeKey("project", view.projectKey);
    const group: ProjectMemoryGroup | undefined = projectGroups.find(
      (g) => g.projectKey === view.projectKey,
    );
    const projectPaths =
      group && group.files.length > 0
        ? group.files.map((f) => f.path)
        : [`projects/${view.projectKey}/PROJECT.md`];
    const loading = projectPaths.some((p) => {
      const d = state.fileDrafts[p];
      return Boolean(d?.loading && !d.base);
    });
    const sections: MemoryReadOnlySection[] = projectPaths.map((path) => {
      const isRoot = path.endsWith("/PROJECT.md");
      const topicMatch = /\/topics\/([^/]+)\.md$/i.exec(path);
      return {
        id: path,
        title: isRoot ? undefined : topicMatch?.[1] ?? path,
        content: state.fileDrafts[path]?.base?.content ?? "",
      };
    });

    return (
      <div className="flex min-h-0 flex-1 flex-col" data-testid="memory-detail-project">
        <MemoryDetailHeader
          backLabel={t("assistant.documents.edit.backToProjects")}
          onBack={() => setView({ kind: "list" })}
        />

        <div className="dokod-memory-detail-scroll flex flex-col gap-4">
          <OverflowTooltip label={group?.title ?? view.projectKey}>
            <h4 className="m-0 shrink-0 truncate type-small-strong text-[var(--text-primary)]">
              {group?.title ?? view.projectKey}
            </h4>
          </OverflowTooltip>
          <MemoryReadOnlyView
            sections={sections}
            loading={loading && !sections.some(section => section.content)}
            emptyTitle={t("assistant.documents.edit.emptyProjectTitle")}
            emptyDescription={t("assistant.documents.edit.emptyProjectDescription")}
            emptyIcon={<ProjectLinedIcon aria-hidden size={17} />}
            emptyVariant="boxed"
            testId="memory-readonly-project"
          />
        </div>

        <div className="dokod-memory-detail-footer">
          <MemoryEditComposer
            scopeKey={scopeKey}
            borderless
            placeholder={t("assistant.documents.edit.placeholders.project")}
            activeEdit={state.activeEdits[scopeKey]}
            error={state.editErrors[scopeKey]}
            errorCode={state.editErrorCodes[scopeKey]}
            notice={state.editNotices[scopeKey]}
            canUndo={Boolean(state.lastUndoableRevision[scopeKey])}
            undoing={state.undoingScope === scopeKey}
            lastSubmitted={state.lastSubmittedInstruction[scopeKey]}
            onSubmit={async (instruction) => {
              const job = await documents.submitMemoryEdit("project", instruction, view.projectKey);
              return job !== null;
            }}
            onUndo={async () => {
              await documents.undoScopeEdit("project", view.projectKey);
            }}
            onConfigureAssistant={onConfigureAssistant && (() => onConfigureAssistant(projectPaths[0]!))}
            testId="memory-composer-project"
          />
        </div>
      </div>
    );
  }

  // Top-level Memory Settings view: Persona & Personal Memory cards + Project Knowledge section.
  const profileRaw =
    state.fileDrafts[MEMORY_USER_PROFILE_PATH]?.base?.content ?? state.drafts.user.base?.content ?? "";
  const generalRaw = state.fileDrafts[MEMORY_USER_GENERAL_PATH]?.base?.content ?? "";

  const hasPersonalContent =
    hasMemoryDocumentContent(profileRaw, generalRaw) ||
    hasManifestContent(state.memoryFiles, MEMORY_USER_PROFILE_PATH) ||
    hasManifestContent(state.memoryFiles, MEMORY_USER_GENERAL_PATH);

  const isMetadataReady =
    state.memoryFilesLoaded ||
    state.drafts.user.base !== null;

  const personalUpdating = state.activeEdits[memoryEditScopeKey("personal")]?.status === "running";
  const isLoadingProjects = !state.memoryFilesLoaded && state.memoryFilesLoading;
  const projectsLoadError = !state.memoryFilesLoaded ? state.memoryFilesError : "";
  const showProjectsHeaderSubtitle =
    isLoadingProjects || Boolean(projectsLoadError) || projectGroups.length > 0;

  return (
    <div className="dokod-memory-overview-scroll">
      <div className="flex flex-col gap-7" data-testid="memory-settings-section">
        <div className="flex flex-col gap-3" data-testid="memory-hero-stack">
          <MemoryHeroCard
            icon={<ThinkingIcon aria-hidden size={16} />}
            title={t("assistant.documents.info.user.title")}
            description={t("assistant.documents.memoryTab.personalMemoryDescription")}
            updating={personalUpdating}
            updatingLabel={t("assistant.documents.edit.updating")}
            showNotSet={isMetadataReady && !hasPersonalContent}
            notSetLabel={t("assistant.documents.notSet")}
            onClick={() => setView({ kind: "personal" })}
            testId="memory-hero-personal"
          />
        </div>

        <section className="flex flex-col gap-2.5" data-testid="memory-projects-section">
          <div className="flex flex-col gap-0.5">
            <h3 className="type-body-strong m-0 flex items-center gap-2 text-[var(--text-primary)]">
              <span>{t("assistant.documents.groups.projects.title")}</span>
              {projectGroups.length > 0 ? (
                <span className="inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-[var(--radius-badge)] bg-[var(--ink-wash-6)] px-1.5 text-[11px] font-medium text-[var(--text-secondary)] tabular-nums">
                  {projectGroups.length}
                </span>
              ) : null}
            </h3>
            {showProjectsHeaderSubtitle ? (
              <p className="m-0 text-[12px] leading-[17px] text-[var(--text-tertiary)]">
                {t("assistant.documents.groups.projects.description")}
              </p>
            ) : null}
          </div>

          {isLoadingProjects ? (
            <ProjectListSkeleton />
          ) : projectsLoadError ? (
            <div className="dokod-settings-card flex items-center justify-between gap-3 px-5 py-4">
              <p role="alert" className="m-0 text-[12.5px] text-[var(--state-danger)]">
                {projectsLoadError}
              </p>
              <Button
                type="button"
                variant="outline"
                size="xs"
                onClick={() => void documents.refreshMemoryFiles()}
              >
                {t("assistant.documents.retry")}
              </Button>
            </div>
          ) : projectGroups.length === 0 ? (
            <Empty variant="boxed" className="min-h-[168px] py-10" data-testid="memory-projects-empty">
              <EmptyHeader className="max-w-md">
                <EmptyMedia
                  variant="icon"
                  className="size-9 rounded-[var(--radius-input)] border border-[var(--border-1)] bg-[var(--background)] text-[var(--text-secondary)] [&_svg:not([class*='size-'])]:size-[17px]"
                >
                  <ProjectLinedIcon aria-hidden size={17} />
                </EmptyMedia>
                <EmptyTitle className="text-[13.5px] font-medium text-[var(--text-primary)]">
                  {t("assistant.documents.groups.projects.empty")}
                </EmptyTitle>
                <EmptyDescription className="text-[12.5px] leading-[19px] text-[var(--text-tertiary)]">
                  {t("assistant.documents.groups.projects.description")}
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : (
            <div className="dokod-settings-card" data-testid="memory-projects-list">
              {projectGroups.map((group) => {
                const projectUpdating =
                  state.activeEdits[memoryEditScopeKey("project", group.projectKey)]?.status === "running";
                return (
                  <SettingRow
                    key={group.projectKey}
                    className="py-3.5"
                    leading={
                      <span
                        className="flex size-8 items-center justify-center rounded-[var(--radius-input)] border border-[var(--border-1)] bg-[var(--surface-well)] text-[var(--text-secondary)]"
                        aria-hidden="true"
                      >
                        <ProjectLinedIcon size={15} />
                      </span>
                    }
                    title={
                      projectUpdating ? (
                        <span className="inline-flex flex-wrap items-center gap-2">
                          <span>{group.title}</span>
                          <StatusBadge
                            tone="running"
                            size="sm"
                            label={t("assistant.documents.edit.updating")}
                          />
                        </span>
                      ) : (
                        group.title
                      )
                    }
                    description={
                      group.projectKey !== group.title ? (
                        <span className="font-mono text-[11.5px]">{group.projectKey}</span>
                      ) : undefined
                    }
                    onPointerEnter={() => void documents.ensureMemoryFiles(group.files.map(file => file.path), true)}
                    onFocus={() => void documents.ensureMemoryFiles(group.files.map(file => file.path), true)}
                    onClick={() => setView({ kind: "project", projectKey: group.projectKey })}
                    data-testid={`memory-project-row-${group.projectKey}`}
                    control={
                      <ChevronRightIcon
                        aria-hidden
                        size={14}
                        className="dokod-memory-card-chevron shrink-0 text-[var(--text-tertiary)]"
                      />
                    }
                  />
                );
              })}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
