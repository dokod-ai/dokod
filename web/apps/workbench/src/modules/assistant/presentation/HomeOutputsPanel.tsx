import { DriveSaveAction } from "../../drive/presentation";
import { memo, useCallback, useContext, useEffect, useMemo, useRef, useState, type FocusEvent, type KeyboardEvent, type RefObject } from "react";
import { useService } from "@dokod/infra/di";
import { BareIconButton } from "@dokod/ui-system/components/bare-icon-button";
import { Button } from "@dokod/ui-system/components/button";
import { Empty, EmptyDescription } from "@dokod/ui-system/components/empty";
import { Spinner } from "@dokod/ui-system/components/spinner";
import {
  CodeXmlIcon,
  FileTextIcon,
  GitMergeIcon,
  GitPullRequestClosedIcon,
  GitPullRequestDraftIcon,
  GitPullRequestIcon,
  ImageFileIcon,
  LocateCrosshairLinedIcon,
  RefreshIcon,
  WebIcon,
} from "@dokod/ui-system/icons";
import { playUiSound } from "@dokod/ui-system/sound";
import { isImeKeyboardEvent } from "@dokod/ui-system/utils";
import { useDokodI18n, type DokodLocale } from "../../../i18n";
import { ListLoadingSkeleton } from "../../../shared/LoadingSkeleton";
import { QuickTooltip } from "../../../shared/QuickTooltip";
import { MarkdownPullRequestContext } from "../../../shared/chat/MarkdownPullRequestContext";
import { isImageDecoded, markImageDecoded } from "../../../shared/chat/imagePreloadCache";
import {
  formatRelativeOutputTime,
  outputKindLabelKey,
} from "../../../shared/outputSearchPresentation";
import { usePaneVisibility, useVisibleSnapshot } from "../../../shared/useVisibleSnapshot";
import { observeDocumentVisibility } from "../../../shared/useVisibleInterval";
import { IAgentWorkbench } from "../../agent/contract";
import { IAssistantHomeOutputs, type HomeOutputsController } from "../contract";
import {
  buildHomeOutputLocateTarget,
  isHomeOutputFileKind,
  splitMiddleEllipsisFilename,
  type HomeOutputItem,
} from "../domain/homeOutputs";
import { createHomeOutputs } from "../homeOutputsComposition";
import {
  HomeOutputRailPeekHost,
  useHomeOutputHoverPeek,
  type HomeOutputHoverPeekRequestCloseContext,
} from "./HomeOutputHoverPeek";
import {
  useAssistantPanelActiveTab,
  useAssistantPanelHeaderContext,
  useAssistantPanelVisible,
} from "./AssistantHomeLayout";
import { useRailScrollFade } from "./useRailScrollFade";

const HomeOutputIcon = memo(function HomeOutputIcon({
  item,
}: {
  readonly item: HomeOutputItem;
}) {
  if (item.kind === "pull-request") {
    if (item.prState === "merged") return <GitMergeIcon aria-hidden size={15} />;
    if (item.prState === "draft") return <GitPullRequestDraftIcon aria-hidden size={15} />;
    if (item.prState === "closed") return <GitPullRequestClosedIcon aria-hidden size={15} />;
    return <GitPullRequestIcon aria-hidden size={15} />;
  }
  if (item.kind === "image") return <ImageFileIcon aria-hidden size={15} />;
  if (item.kind === "html") return <CodeXmlIcon aria-hidden size={15} />;
  if (item.kind === "web-preview") return <WebIcon aria-hidden size={15} />;
  return <FileTextIcon aria-hidden size={15} />;
});

const MiddleEllipsisFilename = memo(function MiddleEllipsisFilename({
  name,
}: {
  readonly name: string;
}) {
  const parts = splitMiddleEllipsisFilename(name);
  if (!parts) {
    return <span className="dokod-home-output-row__filename-plain">{name}</span>;
  }
  return (
    <span className="dokod-home-output-row__filename">
      <span className="dokod-home-output-row__filename-head">{parts.head}</span>
      <span className="dokod-home-output-row__filename-tail">{parts.tail}</span>
    </span>
  );
});

const HomeOutputRow = memo(function HomeOutputRow({
  homeOutputs,
  item,
  locale,
  isRailVisible,
  isActiveRow,
  scrollRootRef,
  registerRowElement,
  onRowFocus,
  onRowPointerEnter,
  onRowPointerLeave,
  onOpen,
  onLocate,
}: {
  readonly homeOutputs: HomeOutputsController;
  readonly item: HomeOutputItem;
  readonly locale: DokodLocale;
  readonly isRailVisible: boolean;
  readonly isActiveRow: boolean;
  readonly scrollRootRef: RefObject<HTMLDivElement | null>;
  readonly registerRowElement: (itemId: string, node: HTMLElement | null) => void;
  readonly onRowFocus: (itemId: string) => void;
  readonly onRowPointerEnter: (item: HomeOutputItem, clientX: number, clientY: number) => void;
  readonly onRowPointerLeave: (
    itemId: string,
    context?: HomeOutputHoverPeekRequestCloseContext,
  ) => void;
  readonly onOpen: (item: HomeOutputItem) => void;
  readonly onLocate: (item: HomeOutputItem) => void;
}) {
  const { t } = useDokodI18n();
  const rowRef = useRef<HTMLDivElement | null>(null);
  const setRowNode = useCallback(
    (node: HTMLDivElement | null) => {
      rowRef.current = node;
      registerRowElement(item.id, node);
    },
    [item.id, registerRowElement],
  );
  const timeLabel = formatRelativeOutputTime(item.timestampMs, locale);
  const isFileRow = isHomeOutputFileKind(item.kind);
  const sourceTitle = item.sourceConversationTitle || item.taskTitle || item.subtitle || "";
  const provenance = sourceTitle || t(outputKindLabelKey(item.kind));
  const canLocate = Boolean(buildHomeOutputLocateTarget(item));

  const syncThumbUrl = homeOutputs.peekThumbnailUrl(item);
  const [resolvedThumb, setResolvedThumb] = useState<{
    readonly id: string;
    readonly url: string | null;
  } | null>(null);
  const [loadedUrl, setLoadedUrl] = useState("");
  const [failedUrl, setFailedUrl] = useState("");

  useEffect(() => {
    if (!isRailVisible || syncThumbUrl || !homeOutputs.canResolveThumbnail(item)) {
      return;
    }
    if (resolvedThumb?.id === item.id) {
      return;
    }
    const element = rowRef.current;
    if (!element) return;

    const controller = new AbortController();
    let started = false;
    let observer: IntersectionObserver | undefined;

    const startResolve = () => {
      if (started || controller.signal.aborted) return;
      started = true;
      observer?.disconnect();
      void homeOutputs
        .resolveThumbnailUrl(item, controller.signal)
        .then((url) => {
          if (controller.signal.aborted) return;
          setResolvedThumb({ id: item.id, url });
        })
        .catch(() => {
          if (controller.signal.aborted) return;
          setResolvedThumb({ id: item.id, url: null });
        });
    };

    if (typeof IntersectionObserver === "undefined") {
      startResolve();
    } else {
      observer = new IntersectionObserver(
        (entries) => {
          if (entries.some((entry) => entry.isIntersecting)) {
            startResolve();
          }
        },
        {
          root: scrollRootRef.current,
          rootMargin: "48px 0px",
          threshold: 0.01,
        },
      );
      observer.observe(element);
    }

    return () => {
      observer?.disconnect();
      controller.abort();
    };
  }, [homeOutputs, isRailVisible, item, resolvedThumb?.id, scrollRootRef, syncThumbUrl]);

  const thumbUrl = syncThumbUrl || (resolvedThumb?.id === item.id ? resolvedThumb.url : null);
  const isThumbUsable = Boolean(thumbUrl && failedUrl !== thumbUrl);
  const isThumbLoaded = Boolean(
    isThumbUsable && thumbUrl && (loadedUrl === thumbUrl || isImageDecoded(thumbUrl)),
  );

  return (
    <div
      ref={setRowNode}
      role="listitem"
      className="dokod-home-output-row"
      data-testid="home-output-row"
      data-home-output-id={item.id}
      data-output-kind={item.kind}
      data-home-output-peek-id={isFileRow ? item.id : undefined}
      data-can-locate={canLocate ? "true" : undefined}
      onPointerEnter={(event) => {
        if (event.pointerType !== "mouse") return;
        if (event.target instanceof Element && event.target.closest("[data-home-output-row-action]")) {
          return;
        }
        onRowPointerEnter(item, event.clientX, event.clientY);
      }}
      onPointerLeave={(event) => {
        if (event.pointerType !== "mouse") return;
        onRowPointerLeave(item.id, {
          fromRow: true,
          clientX: event.clientX,
          clientY: event.clientY,
          relatedTarget: event.relatedTarget,
        });
      }}
    >
      <span className="dokod-home-output-row__lead">
        <span
          className="dokod-home-output-row__icon"
          data-has-thumb={isThumbLoaded ? "true" : undefined}
          aria-hidden="true"
        >
          <HomeOutputIcon item={item} />
          {isThumbUsable && thumbUrl ? (
            <img
              ref={(el) => {
                if (el && el.complete && el.naturalWidth > 0) {
                  markImageDecoded(thumbUrl, {
                    width: el.naturalWidth,
                    height: el.naturalHeight,
                  });
                  if (loadedUrl !== thumbUrl) {
                    setLoadedUrl(thumbUrl);
                  }
                }
              }}
              src={thumbUrl}
              alt=""
              loading="lazy"
              decoding="async"
              referrerPolicy="no-referrer"
              className="dokod-home-output-row__thumb-img"
              data-loaded={isThumbLoaded ? "true" : "false"}
              onLoad={(event) => {
                const img = event.currentTarget;
                markImageDecoded(
                  thumbUrl,
                  img.naturalWidth > 0 && img.naturalHeight > 0
                    ? { width: img.naturalWidth, height: img.naturalHeight }
                    : null,
                );
                setLoadedUrl(thumbUrl);
              }}
              onError={() => {
                setFailedUrl(thumbUrl);
                homeOutputs.markThumbnailFailed(item);
              }}
            />
          ) : null}
        </span>
        {canLocate ? (
          <QuickTooltip label={t("common.commandPalette.outputs.locateConversation")}>
            <BareIconButton
              size="sm"
              sound={false}
              tabIndex={-1}
              className="dokod-home-output-row__locate"
              aria-label={t("common.commandPalette.outputs.locateConversation")}
              title=""
              onFocus={() => onRowFocus(item.id)}
              onPointerDown={(event) => {
                event.stopPropagation();
              }}
              onClick={(event) => {
                event.stopPropagation();
                onLocate(item);
              }}
            >
              <LocateCrosshairLinedIcon aria-hidden size={16} />
            </BareIconButton>
          </QuickTooltip>
        ) : null}
      </span>
      <button
        type="button"
        tabIndex={isActiveRow ? 0 : -1}
        className="dokod-home-output-row__main"
        onFocus={() => onRowFocus(item.id)}
        onClick={() => onOpen(item)}
      >
        <span className="dokod-home-output-row__body">
          {isFileRow ? (
            sourceTitle ? (
              <>
                <span className="dokod-home-output-row__title">{sourceTitle}</span>
                <span className="dokod-home-output-row__meta dokod-home-output-row__meta--filename">
                  <MiddleEllipsisFilename name={item.title} />
                </span>
              </>
            ) : (
              <>
                <span className="dokod-home-output-row__title dokod-home-output-row__title--filename">
                  <MiddleEllipsisFilename name={item.title} />
                </span>
                <span className="dokod-home-output-row__meta">{provenance}</span>
              </>
            )
          ) : (
            <>
              <span className="dokod-home-output-row__title">{item.title}</span>
              <span className="dokod-home-output-row__meta">{provenance}</span>
            </>
          )}
        </span>
        {timeLabel ? (
          <span className="dokod-home-output-row__time" aria-hidden="true">
            {timeLabel}
          </span>
        ) : null}
      </button>
      {item.attachmentId && !item.driveItemId ? (
        <span
          className="relative z-10 inline-flex"
          data-home-output-row-action="true"
          onPointerEnter={(event) => {
            if (event.pointerType !== "mouse") return;
            onRowPointerLeave(item.id, { fromRow: false });
          }}
          onPointerLeave={(event) => {
            if (event.pointerType !== "mouse" || event.buttons !== 0) return;
            if (event.relatedTarget instanceof Node && rowRef.current?.contains(event.relatedTarget)) {
              onRowPointerEnter(item, event.clientX, event.clientY);
            }
          }}
        >
          <DriveSaveAction input={{ kind: "attachment", id: item.attachmentId }} />
        </span>
      ) : null}
    </div>
  );
});

export const HomeOutputsPanel = memo(function HomeOutputsPanel({
  onCloseOverlay,
}: {
  readonly onCloseOverlay?: () => void;
}) {
  const { t, locale } = useDokodI18n();
  const homeOutputs = useService(IAssistantHomeOutputs).open(createHomeOutputs);
  const workbench = useService(IAgentWorkbench);
  const pullRequestBridge = useContext(MarkdownPullRequestContext);

  const homeVisible = usePaneVisibility();
  const panelHeader = useAssistantPanelHeaderContext();
  const panelVisible = useAssistantPanelVisible();
  const activePanelTab = useAssistantPanelActiveTab();
  const isOutputsRailVisible = Boolean(
    homeVisible && (!panelHeader || (panelVisible && activePanelTab === "outputs")),
  );

  const state = useVisibleSnapshot(homeOutputs.store, isOutputsRailVisible);

  // This panel exists only while the tab is enabled, and stays mounted behind the other tabs.
  useEffect(() => homeOutputs.watch(workbench), [homeOutputs, workbench]);
  useEffect(() => {
    if (!isOutputsRailVisible) return;
    const show = (documentVisible: boolean) =>
      documentVisible ? homeOutputs.activate() : homeOutputs.deactivate();
    show(document.visibilityState === "visible");
    const release = observeDocumentVisibility(show);
    return () => {
      release();
      homeOutputs.deactivate();
    };
  }, [homeOutputs, isOutputsRailVisible]);

  const scrollElRef = useRef<HTMLDivElement | null>(null);
  const loadMoreSentinelRef = useRef<HTMLDivElement | null>(null);
  const rowElementsRef = useRef(new Map<string, HTMLElement>());
  const [focusedItemId, setFocusedItemId] = useState("");
  const activeRowId = useMemo(
    () =>
      state.items.some((item) => item.id === focusedItemId)
        ? focusedItemId
        : (state.items[0]?.id ?? ""),
    [focusedItemId, state.items],
  );

  const registerRowElement = useCallback((itemId: string, node: HTMLElement | null) => {
    if (node) {
      rowElementsRef.current.set(itemId, node);
    } else {
      rowElementsRef.current.delete(itemId);
    }
  }, []);

  const resolveRowElement = useCallback(
    (itemId: string) => rowElementsRef.current.get(itemId) ?? null,
    [],
  );

  const itemById = useMemo(
    () => new Map(state.items.map((item) => [item.id, item])),
    [state.items],
  );

  const {
    peekController,
    handleRowPointerEnter,
    handleRowPointerLeave,
    handleListPointerMove,
    handleListScroll,
    handlePeekCancelClose,
    handlePeekClose,
    dismissPeek,
    toggleKeyboardPeek,
  } = useHomeOutputHoverPeek({
    isRailVisible: isOutputsRailVisible,
    resolveRowElement,
  });

  const handleRowFocus = useCallback((itemId: string) => {
    setFocusedItemId(itemId);
  }, []);

  const focusRowMain = useCallback((itemId: string) => {
    const rowEl = rowElementsRef.current.get(itemId);
    const mainBtn = rowEl?.querySelector<HTMLButtonElement>(".dokod-home-output-row__main");
    if (!mainBtn) return;
    setFocusedItemId(itemId);
    mainBtn.focus();
    rowEl?.scrollIntoView({ block: "nearest" });
  }, []);

  const handleListKeyDown = useCallback(
    (event: KeyboardEvent<HTMLDivElement>) => {
      if (event.defaultPrevented || isImeKeyboardEvent(event)) return;
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      const target = event.target instanceof HTMLElement ? event.target : null;
      const rowEl = target?.closest<HTMLElement>("[data-home-output-id]");
      const itemId = rowEl?.dataset.homeOutputId;
      if (!rowEl || !itemId) return;

      const items = state.items;
      const index = items.findIndex((entry) => entry.id === itemId);
      if (index < 0) return;

      const onLocateButton = Boolean(target?.closest(".dokod-home-output-row__locate"));
      const onMainButton = Boolean(target?.closest(".dokod-home-output-row__main"));

      if (event.key === "ArrowDown" || event.key === "ArrowUp" || event.key === "Home" || event.key === "End") {
        event.preventDefault();
        const nextIndex =
          event.key === "ArrowDown"
            ? Math.min(items.length - 1, index + 1)
            : event.key === "ArrowUp"
              ? Math.max(0, index - 1)
              : event.key === "Home"
                ? 0
                : items.length - 1;
        const nextItem = items[nextIndex];
        if (!nextItem) return;
        if (nextIndex !== index || onLocateButton) {
          dismissPeek();
          focusRowMain(nextItem.id);
        }
        return;
      }

      if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
        if (onMainButton) {
          const locateBtn = rowEl.querySelector<HTMLButtonElement>(".dokod-home-output-row__locate");
          if (locateBtn && !locateBtn.disabled) {
            event.preventDefault();
            dismissPeek();
            locateBtn.focus();
          }
          return;
        }
        if (onLocateButton) {
          event.preventDefault();
          focusRowMain(itemId);
        }
        return;
      }

      if (event.key === " " && onMainButton) {
        const item = items[index];
        if (item && isHomeOutputFileKind(item.kind)) {
          event.preventDefault();
          toggleKeyboardPeek(item);
        }
        return;
      }

      if (event.key === "Escape") {
        if (peekController.getThreadId() !== null) {
          event.preventDefault();
          event.stopPropagation();
          dismissPeek();
          return;
        }
        if (onLocateButton) {
          event.preventDefault();
          event.stopPropagation();
          focusRowMain(itemId);
        }
      }
    },
    [dismissPeek, focusRowMain, peekController, state.items, toggleKeyboardPeek],
  );

  const handleListBlur = useCallback(
    (event: FocusEvent<HTMLDivElement>) => {
      const nextTarget = event.relatedTarget instanceof Element ? event.relatedTarget : null;
      if (nextTarget && (event.currentTarget.contains(nextTarget) || nextTarget.closest(".dokod-home-output-peek"))) {
        return;
      }
      if (peekController.getThreadId() !== null) {
        dismissPeek();
      }
    },
    [dismissPeek, peekController],
  );

  const scrollLayoutKey = `${state.loading ? 1 : 0}:${state.error ? 1 : 0}:${state.items.length}:${state.hasMore ? 1 : 0}:${state.loadingMore ? 1 : 0}`;
  const { ref: setScrollElRef, syncOnScroll } = useRailScrollFade(
    scrollLayoutKey,
    scrollElRef,
  );

  useEffect(() => {
    if (
      !isOutputsRailVisible ||
      !state.hasMore ||
      state.loading ||
      state.refreshing ||
      state.loadingMore ||
      state.loadMoreError ||
      state.loadMorePaused
    ) {
      return;
    }
    const root = scrollElRef.current;
    const sentinel = loadMoreSentinelRef.current;
    if (!root || !sentinel || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          homeOutputs.loadMore();
        }
      },
      { root, rootMargin: "120px 0px" },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [
    homeOutputs,
    isOutputsRailVisible,
    state.hasMore,
    state.loadMoreError,
    state.loadMorePaused,
    state.loading,
    state.loadingMore,
    state.refreshing,
  ]);

  const handleLocateOutput = useCallback(
    (item: HomeOutputItem) => {
      dismissPeek();
      playUiSound("tick");
      homeOutputs.locateOutput(item, { onBeforeLocate: onCloseOverlay });
    },
    [dismissPeek, homeOutputs, onCloseOverlay],
  );

  const handleOpenOutput = useCallback(
    (item: HomeOutputItem) => {
      dismissPeek();
      playUiSound("tick");
      homeOutputs.openOutput(item, {
        onBeforeOpen: onCloseOverlay,
        openPullRequest: pullRequestBridge
          ? (repository, number, externalUrl) =>
              pullRequestBridge.openPullRequest(repository, number, "summary", {
                externalUrl,
              })
          : undefined,
      });
    },
    [dismissPeek, homeOutputs, onCloseOverlay, pullRequestBridge],
  );

  const initialLoading =
    state.items.length === 0 && !state.error && (state.loading || !state.loaded);
  const initialError = state.items.length === 0 && Boolean(state.error);
  const showLoadMoreFooter =
    state.hasMore || state.loadingMore || Boolean(state.loadMoreError);
  const isEmpty =
    state.loaded &&
    !state.loading &&
    !state.error &&
    state.items.length === 0 &&
    !showLoadMoreFooter;

  return (
    <div className="dokod-home-outputs" data-testid="home-outputs-panel">
      <div
        ref={setScrollElRef}
        className="dokod-home-outputs__scroll"
        onScroll={(event) => {
          syncOnScroll(event.currentTarget);
          handleListScroll();
        }}
        onPointerMove={(event) => {
          if (event.pointerType !== "mouse") return;
          handleListPointerMove(event.clientX, event.clientY, event.target, event.buttons);
        }}
      >
        {initialLoading ? (
          <ListLoadingSkeleton
            label={t("assistant.outputsRail.loading")}
            className="px-1 pt-1"
            rows={5}
            delayMs={0}
          />
        ) : (
          <section className="dokod-home-tasks__group">
            <div className="dokod-home-tasks__group-bar">
              <span className="dokod-home-tasks__group-head dokod-home-tasks__group-head--static">
                <span className="dokod-home-tasks__group-label">
                  <span>{t("assistant.outputsRail.sectionTitle")}</span>
                  {state.items.length > 0 || state.hasMore ? (
                    <span className="dokod-home-tasks__group-count tabular-nums">
                      {state.hasMore ? `${state.items.length}+` : state.items.length}
                    </span>
                  ) : null}
                </span>
              </span>
              <div className="dokod-inspector-toolbar-right">
                <QuickTooltip label={t("assistant.outputsRail.refresh")}>
                  <BareIconButton
                    size="sm"
                    aria-label={t("assistant.outputsRail.refresh")}
                    title=""
                    disabled={state.refreshing || state.loading}
                    onClick={() => {
                      playUiSound("tick");
                      homeOutputs.refresh();
                    }}
                  >
                    <RefreshIcon
                      aria-hidden
                      size={13}
                      className="dokod-inbox-refresh-icon"
                      data-spinning={state.refreshing ? "true" : undefined}
                    />
                  </BareIconButton>
                </QuickTooltip>
              </div>
            </div>

            {initialError ? (
              <div className="dokod-home-tasks__empty" role="alert">
                <p className="m-0">{t("assistant.outputsRail.loadFailed")}</p>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    playUiSound("tick");
                    homeOutputs.retry();
                  }}
                >
                  {t("assistant.conversation.retry")}
                </Button>
              </div>
            ) : isEmpty ? (
              <div className="px-2 pt-2">
                <Empty variant="boxed">
                  <EmptyDescription>{t("assistant.outputsRail.empty")}</EmptyDescription>
                </Empty>
              </div>
            ) : (
              <>
                {state.error ? (
                  <div role="alert" className="dokod-home-outputs__inline-error">
                    <span className="truncate">{t("assistant.outputsRail.refreshFailed")}</span>
                    <Button
                      type="button"
                      size="xs"
                      variant="ghost"
                      disabled={state.refreshing}
                      onClick={() => {
                        playUiSound("tick");
                        homeOutputs.refresh();
                      }}
                    >
                      {t("assistant.conversation.retry")}
                    </Button>
                  </div>
                ) : null}

                {state.items.length > 0 ? (
                  <div
                    role="list"
                    className="dokod-home-outputs__list"
                    onKeyDown={handleListKeyDown}
                    onBlur={handleListBlur}
                  >
                    {state.items.map((item) => (
                      <HomeOutputRow
                        key={item.id}
                        homeOutputs={homeOutputs}
                        item={item}
                        locale={locale}
                        isRailVisible={isOutputsRailVisible}
                        isActiveRow={item.id === activeRowId}
                        scrollRootRef={scrollElRef}
                        registerRowElement={registerRowElement}
                        onRowFocus={handleRowFocus}
                        onRowPointerEnter={handleRowPointerEnter}
                        onRowPointerLeave={handleRowPointerLeave}
                        onOpen={handleOpenOutput}
                        onLocate={handleLocateOutput}
                      />
                    ))}
                  </div>
                ) : null}

                {showLoadMoreFooter ? (
                  <div
                    ref={loadMoreSentinelRef}
                    className="dokod-home-outputs__footer"
                    data-testid="home-outputs-load-more"
                  >
                    {state.loadMoreError ? (
                      <div role="alert" className="dokod-home-outputs__footer-error">
                        <span className="truncate">{t("assistant.outputsRail.loadFailed")}</span>
                        <Button
                          type="button"
                          size="xs"
                          variant="ghost"
                          disabled={state.loadingMore}
                          onClick={() => {
                            playUiSound("tick");
                            homeOutputs.retryLoadMore();
                          }}
                        >
                          {t("assistant.conversation.retry")}
                        </Button>
                      </div>
                    ) : state.loadingMore ? (
                      <div role="status" className="dokod-home-outputs__footer-status">
                        <Spinner size={12} title={t("common.status.loading")} />
                        <span>{t("common.status.loading")}</span>
                      </div>
                    ) : state.loadMorePaused || state.items.length === 0 ? (
                      <Button
                        type="button"
                        size="xs"
                        variant="ghost"
                        disabled={state.loadingMore}
                        onClick={() => {
                          playUiSound("tick");
                          homeOutputs.retryLoadMore();
                        }}
                      >
                        {t("assistant.tasksRail.loadMore")}
                      </Button>
                    ) : (
                      <span className="dokod-home-outputs__sentinel" aria-hidden="true" />
                    )}
                  </div>
                ) : null}
              </>
            )}
          </section>
        )}
      </div>
      <HomeOutputRailPeekHost
        peekController={peekController}
        itemById={itemById}
        resolveRowElement={resolveRowElement}
        onPeekClose={handlePeekClose}
        onPeekDismiss={dismissPeek}
        onPeekEscape={focusRowMain}
        onPeekCancelClose={handlePeekCancelClose}
        onPeekRequestClose={handleRowPointerLeave}
        onOpen={handleOpenOutput}
      />
    </div>
  );
});
