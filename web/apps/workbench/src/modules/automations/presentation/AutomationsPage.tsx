import type { Automation } from "@dokod/sdk";
import { Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { useService } from "@dokod/infra/di";
import { Button } from "@dokod/ui-system/components/button";
import { PageHeader } from "@dokod/ui-system/components/page-header";
import { SegmentBar } from "@dokod/ui-system/components/segment-bar";
import { Spinner } from "@dokod/ui-system/components/spinner";
import { toast } from "@dokod/ui-system/components/sonner";
import { playUiSound } from "@dokod/ui-system/sound";
import "./automations.css";
import { ConfirmPopover } from "../../../shared/ConfirmPopover";
import { SparklesLinedIcon } from "@dokod/ui-system/icons/linear-icons";
import {
  AddIcon,
  ArrowLeftIcon,
  CheckIcon,
  ViewGridLinedIcon,
} from "@dokod/ui-system/icons/system-icons";
import { useDokodI18n } from "../../../i18n";
import { formatEntityDocumentTitle, useSurfaceDocumentTitle } from "../../../host/documentTitle";
import { useSurfaceBootReady } from "../../../shared/useSurfaceBootReady";
import { AutomationsNavigationIcon } from "../../../shared/WorkbenchSurfaceIcons";
import { preloadableLazy } from "../../../shared/preloadableLazy";
import { SurfaceErrorBoundary } from "../../../shared/SurfaceErrorBoundary";
import { ErrorStateAction, WorkbenchError } from "../../../shared/WorkbenchError";
import { IAgentWorkbench } from "../../agent/contract";
import { IAssistantMatters, IAssistantService } from "../../assistant/contract";
import { automationMentionMarkdown, IAutomationSummaryCatalog } from "../contract";
import type { AutomationFilter } from "../domain/models";
import type { AutomationExampleSceneId } from "../domain/templates";
import { AutomationTemplates } from "./AutomationTemplates";
import { AutomationSidebar } from "./AutomationSidebar";
import { AutomationDetail, preloadAutomationDetail } from "./automationDetailLazy";
import { Hint, Problem, useAutomations } from "./shared";
import { AutomationCreateButton, AutomationWorkspaceSkeleton } from "./AutomationsLoading";

const automationEditor = preloadableLazy(() =>
  import("./AutomationEditor").then(({ AutomationEditor }) => ({ default: AutomationEditor })),
);
const AutomationEditor = automationEditor.Component;
const preloadAutomationEditor = () => {
  void automationEditor.preload().catch(() => undefined);
};

const warmAutomationDetail = () => {
  void preloadAutomationDetail().catch(() => undefined);
};

export function AutomationsPage({ showLoadingSkeleton, onOpenAssistantSettings }: {
  showLoadingSkeleton: boolean;
  onOpenAssistantSettings: () => void;
}) {
  const { t } = useDokodI18n();
  const navigate = useNavigate();
  const workbench = useService(IAgentWorkbench);
  const assistant = useService(IAssistantService);
  const assistantMatters = useService(IAssistantMatters);
  const summaryCatalog = useService(IAutomationSummaryCatalog);
  const { state, service } = useAutomations();
  useEffect(() => {
    preloadAutomationEditor();
    warmAutomationDetail();
  }, []);
  const content = useRef<HTMLElement>(null);
  const [narrowView, setNarrowView] = useState<"list" | "detail">("detail");
  const [revealRunOf, setRevealRunOf] = useState("");
  const handleRunRevealed = useCallback(() => setRevealRunOf(""), []);
  useEffect(() => {
    void service.activate();
    return () => service.deactivate();
  }, [service]);
  const selected = state.items.find((item) => item.id === state.selectedId);
  const selectedDetail = useMemo(
    () => (selected ? (JSON.parse(JSON.stringify(selected)) as Automation) : undefined),
    [selected],
  );
  const initialLoading =
    !state.loaded && !state.signedOut && (state.loading || !state.error);
  const editing = !!state.draft;
  const showingTemplates = !editing && state.showingTemplates;
  const hasRules = state.items.length > 0;
  const showSidebar = !editing && !showingTemplates && hasRules;
  useSurfaceDocumentTitle(
    showingTemplates
      ? formatEntityDocumentTitle(
          t("automations.templates.pageTitle"),
          t("agent.navigation.labels.automations"),
        )
      : editing
        ? formatEntityDocumentTitle(
            state.draft?.title,
            t("agent.navigation.labels.automations"),
          )
        : showSidebar && selected
          ? formatEntityDocumentTitle(
              selected.title,
              t("agent.navigation.labels.automations"),
            )
          : null,
  );
  useSurfaceBootReady(
    !initialLoading && !editing && (!showSidebar || !selectedDetail),
    !state.loaded && Boolean(state.error),
  );
  const gallery = !editing && !showSidebar && state.loaded;
  const [scene, setScene] = useState<AutomationExampleSceneId>("all");
  const galleryScroll = useRef(0);
  useLayoutEffect(() => {
    content.current?.scrollTo({ top: gallery ? galleryScroll.current : 0 });
  }, [gallery, state.draft?.key, state.selectedId]);
  const effectiveNarrowView = selectedDetail ? narrowView : "list";
  useEffect(() => {
    if (!editing) return;
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      if (service.store.saving || service.isDraftDirty()) {
        event.preventDefault();
      }
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [editing, service]);
  const creating = editing && !state.draft?.id;
  const handleAskAssistantToCreate = () => {
    playUiSound("tick");
    assistantMatters?.exitMatter();
    const mainId = assistant.store.agent?.mainRouterConversationId;
    if (mainId) assistant.selectTab(mainId);
    assistant.stagePrompt(t("automations.page.askAssistantPrompt"));
    workbench.navigate("home");
    void navigate("/");
  };
  const handleAskAssistant = (item: Automation) => {
    const mention = automationMentionMarkdown(item.id, item.title);
    if (!mention) return;
    playUiSound("tick");
    assistantMatters?.exitMatter();
    summaryCatalog.upsert(item);
    const mainId = assistant.store.agent?.mainRouterConversationId;
    if (mainId) assistant.selectTab(mainId);
    assistant.stageMention(mention);
    workbench.navigate("home");
    void navigate("/");
  };
  const headerActions = editing ? undefined : (
    <>
      {showSidebar ? (
        <Button
          type="button"
          variant="ghost"
          onClick={() => service.openTemplates()}
        >
          <ViewGridLinedIcon aria-hidden size={14} />
          {t("automations.page.templatesAction")}
        </Button>
      ) : null}
      {gallery && state.items.length === 0 ? (
        <Button
          type="button"
          variant="outline"
          data-testid="automation-empty-chat-entry"
          onClick={handleAskAssistantToCreate}
        >
          <SparklesLinedIcon aria-hidden size={14} />
          {t("automations.page.askAssistantAction")}
        </Button>
      ) : null}
      <AutomationCreateButton
        blank={gallery}
        onPreload={preloadAutomationEditor}
        onCreate={() => service.create()}
      />
    </>
  );
  const [discardAt, setDiscardAt] = useState<"back" | "cancel" | null>(null);
  useEffect(() => {
    if (!editing) setDiscardAt(null);
  }, [editing]);
  const notice = state.notice;
  useEffect(() => {
    if (!notice) return;
    const pendingNotice = service.takeNotice();
    if (pendingNotice) toast.success(pendingNotice);
  }, [notice, service]);
  const discardAction = (position: "back" | "cancel") => (
    <ConfirmPopover
      open={discardAt === position}
      onOpenChange={(open) => setDiscardAt(open ? position : null)}
      side={position === "back" ? "bottom" : "top"}
      align={position === "back" ? "start" : "end"}
      tone="destructive"
      title={t("automations.page.discardDialogTitle")}
      description={t("assistant.documents.closeConfirmDescription")}
      confirmLabel={t("assistant.documents.discardChanges")}
      cancelLabel={t("common.actions.cancel")}
      onConfirm={() => {
        setDiscardAt(null);
        service.closeEditor();
      }}
      anchor={
        <Button
          type="button"
          variant="ghost"
          size={position === "back" ? "sm" : "lg"}
          className={
            position === "back"
              ? "-ml-2 h-6 px-2 text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              : undefined
          }
          disabled={state.saving}
          onClick={() => {
            if (service.isDraftDirty()) {
              setDiscardAt(discardAt === position ? null : position);
            } else {
              service.closeEditor();
            }
          }}
        >
          {position === "back" ? (
            <>
              <ArrowLeftIcon size={14} aria-hidden />
              {t("automations.page.back")}
            </>
          ) : (
            t("common.actions.cancel")
          )}
        </Button>
      }
    />
  );
  const backAction = editing ? discardAction("back") : showingTemplates && hasRules ? (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      className="-ml-2 h-6 px-2 text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
      onClick={() => service.closeTemplates()}
    >
      <ArrowLeftIcon size={14} aria-hidden />
      {t("automations.page.back")}
    </Button>
  ) : undefined;
  const changeFilter = (next: AutomationFilter) => {
    setNarrowView("list");
    service.setFilter(next);
  };
  const filterControls = showSidebar ? (
    <SegmentBar<AutomationFilter>
      ariaLabel={t("automations.page.filterTriggerAria")}
      width="equal"
      className="w-full"
      size="compact"
      value={state.filter}
      segments={[
        { value: "time", label: t("automations.page.filterScheduled") },
        { value: "event", label: t("automations.page.filterGitHub") },
      ]}
      onValueChange={changeFilter}
    />
  ) : undefined;
  const header = (
    <PageHeader
      variant="editorial"
      back={backAction}
      icon={<AutomationsNavigationIcon size={18} filled />}
      title={
        editing
          ? creating
            ? t("automations.editor.headingCreate")
            : t("automations.editor.headingEdit")
          : showingTemplates
            ? t("automations.templates.pageTitle")
            : t("automations.page.title")
      }
      subtitle={
        showingTemplates
          ? t("automations.templates.pageSubtitle")
          : t("automations.page.introSubtitle")
      }
      actions={headerActions}
    />
  );
  const banners = (
    <>
      {state.signedOut && (
        <WorkbenchError className="py-2" message={t("automations.page.sessionExpiredBanner")}>
          <ErrorStateAction onClick={() => service.startLogin()}>{t("automations.page.signInAgain")}</ErrorStateAction>
        </WorkbenchError>
      )}
      <Problem
        message={state.error}
        retry={() => void service.refresh()}
      />
      {state.unconfirmedRuns[state.selectedId] !== undefined && (
        <WorkbenchError
          className="py-2"
          message={t("automations.service.runUnconfirmed")}
          retryLabel={t("automations.page.refreshHistory")}
          onRetry={() => void service.refreshHistory()}
        />
      )}
    </>
  );

  const loadingContent = showLoadingSkeleton && <AutomationWorkspaceSkeleton />;

  if (!showSidebar) {
    return (
      <section
        id="automation-workspace"
        onScroll={gallery ? (event) => { galleryScroll.current = event.currentTarget.scrollTop; } : undefined}
        ref={content}
        className="dokod-page-surface dokod-surface-automations h-full min-h-0 flex-1 overflow-y-auto [scrollbar-gutter:stable]"
        aria-label={t("automations.page.title")}
        aria-busy={initialLoading && !state.draft}
      >
        <div className={editing ? "dokod-grid-page !pb-0" : "dokod-grid-page"}>
          {header}
          <div className="automation-page automation-page--editorial dokod-page-content" data-layout="focused">
            {banners}
            {state.draft ? (
              <SurfaceErrorBoundary resetKey={String(state.draft.key)}>
                <Suspense fallback={<AutomationWorkspaceSkeleton />}>
                  <AutomationEditor
                    paused={selected?.id === state.draft.id && selected.state === "paused"}
                    discardConfirmOpen={discardAt !== null}
                    onRequestDiscard={() => setDiscardAt("cancel")}
                  />
                </Suspense>
              </SurfaceErrorBoundary>
            ) : initialLoading ? (
              loadingContent
            ) : !state.loaded ? (
              <div className="automation-empty" role="status">
                <p>{t("automations.page.loadFailed")}</p>
              </div>
            ) : (
              <div className="dokod-page-content pb-4">
                <AutomationTemplates
                  scene={scene}
                  onSceneChange={setScene}
                  onPreloadEditor={preloadAutomationEditor}
                />
              </div>
            )}
          </div>
          {editing && (
            <footer className="automation-editor-actions">
              {discardAction("cancel")}
              <Hint reason={state.saveBlocked}>
                <Button
                  type="button"
                  size="lg"
                  disabled={!!state.saveBlocked}
                  unsaved={!creating && !state.saving && !state.saveBlocked && service.isDraftDirty()}
                  aria-busy={state.saving}
                  onClick={() => void service.save()}
                >
                  {state.saving ? (
                    <Spinner size={16} />
                  ) : (
                    <CheckIcon aria-hidden size={16} />
                  )}
                  {t("automations.editor.saveButton")}
                </Button>
              </Hint>
            </footer>
          )}
        </div>
      </section>
    );
  }

  return (
    <div className="dokod-page-surface dokod-surface-automations flex h-full min-h-0 min-w-0 flex-col">
      <div className="dokod-grid-page !pb-0 shrink-0">{header}</div>
      <section
        className="automation-page"
        data-layout="split"
        data-narrow-view={effectiveNarrowView}
        aria-label={t("automations.page.title")}
      >
        <AutomationSidebar
          filters={filterControls}
          onFilterChange={changeFilter}
          initialLoading={!state.loaded && state.loading}
          onPreloadRule={id => {
            warmAutomationDetail();
            service.preloadHistory(id);
          }}
          onSelectRule={(id) => {
            setNarrowView("detail");
            void service.select(id);
          }}
          onRevealRun={setRevealRunOf}
          onAskAssistant={(item) => handleAskAssistant(JSON.parse(JSON.stringify(item)) as Automation)}
        />
        <section
          id="automation-workspace"
          ref={content}
          className="automation-content"
          aria-label={t("automations.page.workspaceLabel")}
          aria-busy={initialLoading && !state.draft}
        >
          {banners}
          {selectedDetail ? (
            <SurfaceErrorBoundary resetKey={selectedDetail.id}>
              <Suspense fallback={<AutomationWorkspaceSkeleton />}>
                <AutomationDetail
                  item={selectedDetail}
                  revealRun={revealRunOf === selectedDetail.id}
                  onRunRevealed={handleRunRevealed}
                  onBackToList={() => setNarrowView("list")}
                  onAskAssistant={handleAskAssistant}
                  onOpenAssistantSettings={onOpenAssistantSettings}
                />
              </Suspense>
            </SurfaceErrorBoundary>
          ) : initialLoading ? (
            loadingContent
          ) : !state.loaded ? (
            <div className="automation-empty" role="status">
              <p>{t("automations.page.loadFailed")}</p>
            </div>
          ) : (
            <div className="automation-empty" role="status">
              <p>
                {state.filter === "event"
                  ? t("automations.sidebar.emptyGitHub")
                  : t("automations.sidebar.emptyScheduled")}
              </p>
              <div className="flex flex-wrap items-center justify-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => changeFilter(state.filter === "time" ? "event" : "time")}
                >
                  {state.filter === "time"
                    ? t("automations.page.filterGitHub")
                    : t("automations.page.filterScheduled")}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => service.openTemplates()}
                >
                  <ViewGridLinedIcon aria-hidden size={14} />
                  {t("automations.page.templatesAction")}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  data-testid="automation-empty-chat-entry"
                  onClick={handleAskAssistantToCreate}
                >
                  <SparklesLinedIcon aria-hidden size={14} />
                  {t("automations.page.askAssistantAction")}
                </Button>
                <Button
                  type="button"
                  variant="default"
                  size="sm"
                  onMouseEnter={preloadAutomationEditor}
                  onFocus={preloadAutomationEditor}
                  onPointerDown={preloadAutomationEditor}
                  onClick={() => service.create()}
                >
                  <AddIcon aria-hidden size={14} />
                  {t("automations.page.newAction")}
                </Button>
              </div>
            </div>
          )}
        </section>
      </section>
    </div>
  );
}
