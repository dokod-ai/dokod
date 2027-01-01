import "./agentModelSources.css";
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { useSnapshot } from "valtio";
import { Badge } from "@dokod/ui-system/components/badge";
import { BareIconButton } from "@dokod/ui-system/components/bare-icon-button";
import { Button } from "@dokod/ui-system/components/button";
import { ConfirmationDialog } from "@dokod/ui-system/components/confirmation-dialog";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@dokod/ui-system/components/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@dokod/ui-system/components/dropdown-menu";
import { SegmentBar, type SegmentBarItem } from "@dokod/ui-system/components/segment-bar";
import { StatusDot } from "@dokod/ui-system/components/status-dot";
import { Switch } from "@dokod/ui-system/components/switch";
import {
  AddIcon,
  ChevronDownIcon,
  DeleteIcon,
  EditIcon,
  MoreHorizontalIcon,
} from "@dokod/ui-system/icons/system-icons";
import {
  ModelSourceEditor,
  ModelSourceFact,
  ModelSourceFlow,
  ModelSourceMeta,
  type ModelSourceDraft,
  type ModelSourceFieldErrors,
} from "../../../shared/chat/ModelSource";
import {
  MAX_MODEL_SOURCE_API_KEY_BYTES,
  MAX_MODEL_SOURCE_BASE_URL_BYTES,
  MAX_MODEL_SOURCE_NAME_BYTES,
  utf8ByteLength,
  validateModelSourceDraft,
} from "../../../shared/chat/modelSourceValidation";
import {
  agentDisplayName,
  type AgentModelSourceSummary,
  type AgentSourcesService,
  type AgentManagementService,
  type ModelSource,
} from "../contract";
import {
  catalogModelApis,
  isApiSourceCompatibleWithModelApis,
  supportedModelSourceOptions,
} from "../domain/modelSourceCompatibility";
import { ModelSourceDeleteImpact } from "./ModelSourceDeleteImpact";
import { useDokodI18n } from "../../../i18n";
import { InlineLoadingSkeleton } from "../../../shared/LoadingSkeleton";

export type AgentModelSourceTab = "official" | "apikey";

export interface OfficialSegmentConfig {
  visible: boolean;
  signedIn: boolean;
  pending: boolean;
  content: ReactNode | ((state: { active: boolean }) => ReactNode);
}

type TabSelectionState = {
  tab: AgentModelSourceTab;
  source: "default" | "user" | "forced" | "fallback";
};

type FormFocusTarget =
  | { kind: "add" }
  | { kind: "edit"; sourceId: string }
  | null;

export function resolveAvailableModelSourceTabs({
  showOfficial,
}: {
  showOfficial: boolean;
}): AgentModelSourceTab[] {
  const tabs: AgentModelSourceTab[] = [];
  if (showOfficial) tabs.push("official");
  tabs.push("apikey");
  return tabs;
}

export function resolveDefaultModelSourceTab({
  availableTabs,
  officialSignedIn,
  officialPending,
  forceOfficial = false,
  boundApiCount,
}: {
  availableTabs: readonly AgentModelSourceTab[];
  officialSignedIn: boolean;
  officialPending: boolean;
  forceOfficial?: boolean;
  boundApiCount: number;
}): AgentModelSourceTab {
  if ((forceOfficial || officialPending) && availableTabs.includes("official")) {
    return "official";
  }
  if (officialSignedIn && availableTabs.includes("official")) {
    return "official";
  }
  if (boundApiCount > 0 && availableTabs.includes("apikey")) {
    return "apikey";
  }
  return availableTabs[0] ?? "apikey";
}

const emptyDraft: ModelSourceDraft = {
  name: "",
  baseUrl: "",
  apiKey: "",
  protocol: "openai",
  wireApi: "responses",
};

/** Source mutations belong to the installed Agent's service. Only unsaved fields live here. */
function formatSourceHost(baseUrl: string): string {
  try {
    return new URL(baseUrl).host || baseUrl;
  } catch {
    return baseUrl;
  }
}

export function AgentModelSources({
  service,
  account,
  officialAccount,
  officialSegment,
  sourceSummary,
  apiKeyOnly = false,
  defaultAdding = false,
  resetKey,
  forceOfficialToken,
  onSourceReady,
  onCancelAdding,
}: {
  service: AgentSourcesService;
  account: AgentManagementService;
  officialAccount?: ReactNode;
  officialSegment?: OfficialSegmentConfig;
  /** Directory-level bound source summary for zero-shift first render before full catalog/binding read finishes. */
  sourceSummary?: readonly AgentModelSourceSummary[];
  /** Shows only the API Key panel (used inside the dedicated "Add API Key" dialog). */
  apiKeyOnly?: boolean;
  /** Opens the new API Key form immediately on mount. */
  defaultAdding?: boolean;
  /** Resets active segment selection and unsaved drafts when reopening the modal. */
  resetKey?: string | number;
  /** Forces focus onto the Official Account segment when triggered externally (e.g. Sign-in pill on AgentCard). */
  forceOfficialToken?: number;
  /** Called after saving a new API Key or binding an existing one to this Agent. */
  onSourceReady?: () => void;
  /** Called when cancelling the initial add form in the dedicated dialog. */
  onCancelAdding?: () => void;
}) {
  const { t } = useDokodI18n();
  const state = useSnapshot(service.store);
  const catalog = useSnapshot(account.store);
  const id = useId();
  void catalog.agentsByComputer;
  const [editing, setEditing] = useState<string | null>(null);
  const [adding, setAdding] = useState(defaultAdding);
  const [pinnedIds, setPinnedIds] = useState<readonly string[]>([]);
  const [deleteTarget, setDeleteTarget] = useState<ModelSource | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const [clientFieldErrors, setClientFieldErrors] = useState<ModelSourceFieldErrors>({});
  const [newId, setNewId] = useState(() => crypto.randomUUID());
  const supportedModelApis = catalogModelApis(catalog.directory.catalog, service.agentKey);
  const protocolOptions = useMemo(
    () => supportedModelSourceOptions(supportedModelApis),
    [supportedModelApis],
  );
  const defaultDraft = useMemo<ModelSourceDraft>(
    () => ({
      ...emptyDraft,
      protocol: protocolOptions.defaultDraft.protocol,
      wireApi: protocolOptions.defaultDraft.wireApi,
    }),
    [protocolOptions],
  );
  const [draft, setDraft] = useState<ModelSourceDraft>(defaultDraft);
  const [formAutoFocus, setFormAutoFocus] = useState(defaultAdding);
  const addButtonRef = useRef<HTMLButtonElement>(null);
  const editButtonRefs = useRef(new Map<string, HTMLButtonElement>());
  const nameInputRef = useRef<HTMLInputElement>(null);
  const baseUrlInputRef = useRef<HTMLInputElement>(null);
  const apiKeyInputRef = useRef<HTMLInputElement>(null);
  const returnFocusRef = useRef<FormFocusTarget>(null);
  const pendingFocusRestoreRef = useRef<FormFocusTarget>(null);
  useEffect(() => {
    void service.refreshConfiguration();
  }, [service]);
  useEffect(() => {
    if (editing !== null || !supportedModelApis) return;
    setDraft((current) => {
      if (isApiSourceCompatibleWithModelApis(current, supportedModelApis)) {
        return current;
      }
      return {
        ...current,
        protocol: defaultDraft.protocol,
        wireApi: defaultDraft.wireApi,
      };
    });
  }, [defaultDraft.protocol, defaultDraft.wireApi, editing, supportedModelApis]);
  const pending = state.busy || state.phase !== "ready" || !service.canMutate();
  const switchDisabled = state.phase !== "ready" || !service.canMutate();
  const bound = new Set(
    state.phase === "ready"
      ? state.sources.map((source) => source.modelSourceId)
      : (sourceSummary ?? []).map((source) => source.modelSourceId),
  );
  const allApiSources = catalog.sources.filter(
    (source) => source.kind === "api",
  );
  const pinnedSet = new Set(pinnedIds);
  const apiSources = allApiSources.filter(
    (source) =>
      bound.has(source.modelSourceId) ||
      pinnedSet.has(source.modelSourceId) ||
      source.modelSourceId === editing,
  );
  const otherAccountSources = allApiSources.filter(
    (source) =>
      !bound.has(source.modelSourceId) &&
      !pinnedSet.has(source.modelSourceId) &&
      source.modelSourceId !== editing,
  );
  const shared = otherAccountSources.filter((source) =>
    isApiSourceCompatibleWithModelApis(source, supportedModelApis),
  );

  function pinId(sourceId: string) {
    setPinnedIds((current) =>
      current.includes(sourceId) ? current : [...current, sourceId],
    );
  }
  function unpinId(sourceId: string) {
    setPinnedIds((current) => current.filter((item) => item !== sourceId));
  }
  function clearFormErrors() {
    setClientFieldErrors({});
    if (state.phase === "ready" && state.error) {
      service.clearError();
    }
  }
  function reset(restoreFocus: FormFocusTarget = null) {
    if (restoreFocus) {
      pendingFocusRestoreRef.current = restoreFocus;
    }
    setEditing(null);
    setAdding(false);
    setFormAutoFocus(false);
    setDraft(defaultDraft);
    setNewId(crypto.randomUUID());
    clearFormErrors();
  }
  function startAdding() {
    returnFocusRef.current = { kind: "add" };
    setEditing(null);
    setAdding(true);
    setFormAutoFocus(true);
    clearFormErrors();
  }
  function edit(source: ModelSource) {
    returnFocusRef.current = { kind: "edit", sourceId: source.modelSourceId };
    setAdding(false);
    setEditing(source.modelSourceId);
    setFormAutoFocus(true);
    setDraft({
      name: source.name,
      baseUrl: source.baseUrl,
      apiKey: "",
      protocol: source.protocol,
      wireApi: source.wireApi,
    });
    clearFormErrors();
  }
  function openDeleteConfirm(source: ModelSource) {
    setDeleteError("");
    setDeleteTarget(source);
  }
  async function save() {
    const validation = validateModelSourceDraft(draft, { canKeepApiKey });
    if (!validation.valid) {
      const nextErrors: { name?: string; baseUrl?: string; apiKey?: string } = {};
      if (validation.nameError === "required") {
        nextErrors.name = t("common.chat.modelSource.errors.nameRequired");
      } else if (validation.nameError === "too_long") {
        nextErrors.name = t("common.chat.modelSource.errors.nameTooLong", {
          max: MAX_MODEL_SOURCE_NAME_BYTES,
          current: validation.nameBytes,
        });
      } else if (validation.nameError === "invalid_chars") {
        nextErrors.name = t("common.chat.modelSource.errors.nameInvalidChars");
      }
      if (validation.baseUrlError === "required") {
        nextErrors.baseUrl = t("common.chat.modelSource.errors.baseUrlRequired");
      } else if (validation.baseUrlError === "too_long") {
        nextErrors.baseUrl = t("common.chat.modelSource.errors.baseUrlTooLong", {
          max: MAX_MODEL_SOURCE_BASE_URL_BYTES,
        });
      } else if (validation.baseUrlError === "invalid") {
        nextErrors.baseUrl = t("common.chat.modelSource.errors.baseUrlInvalid");
      }
      if (validation.apiKeyError === "required") {
        nextErrors.apiKey =
          editing !== null && !canKeepApiKey
            ? t("common.chat.modelSource.errors.apiKeyInvalid")
            : t("common.chat.modelSource.errors.apiKeyRequired");
      } else if (validation.apiKeyError === "too_long") {
        nextErrors.apiKey = t("common.chat.modelSource.errors.apiKeyTooLong", {
          max: MAX_MODEL_SOURCE_API_KEY_BYTES,
        });
      }
      setClientFieldErrors(nextErrors);
      if (state.phase === "ready" && state.error) {
        service.clearError();
      }
      const firstInvalidInput = nextErrors.name
        ? nameInputRef.current
        : nextErrors.baseUrl
          ? baseUrlInputRef.current
          : nextErrors.apiKey
            ? apiKeyInputRef.current
            : null;
      firstInvalidInput?.focus();
      firstInvalidInput?.scrollIntoView?.({ block: "nearest" });
      return;
    }
    setClientFieldErrors({});
    const savedId = editing ?? newId;
    const isCreating = editing === null;
    if (
      await service.save(
        {
          modelSourceId: savedId,
          name: draft.name.trim(),
          baseUrl: draft.baseUrl.trim(),
          apiKey: draft.apiKey.trim(),
          protocol: draft.protocol,
          wireApi: draft.protocol === "anthropic" ? "responses" : draft.wireApi,
          kind: "api",
          agentKey: "",
        },
        { bind: isCreating },
      )
    ) {
      reset(!isCreating ? { kind: "edit", sourceId: savedId } : { kind: "add" });
      if (isCreating || bound.has(savedId)) {
        onSourceReady?.();
      }
      return;
    }
    const serverCode = service.store.errorCode;
    const serverInvalidInput =
      serverCode === "MODEL_SOURCE_NAME_INVALID"
        ? nameInputRef.current
        : serverCode === "MODEL_SOURCE_BASE_URL_INVALID"
          ? baseUrlInputRef.current
          : serverCode === "MODEL_SOURCE_API_KEY_INVALID"
            ? apiKeyInputRef.current
            : null;
    serverInvalidInput?.focus();
    serverInvalidInput?.scrollIntoView?.({ block: "nearest" });
  }
  async function remove(source: ModelSource) {
    if (deleting) return;
    setDeleting(true);
    setDeleteError("");
    try {
      const result = await account.deleteSource(source.modelSourceId);
      if (result.ok) {
        if (editing === source.modelSourceId) reset({ kind: "add" });
        unpinId(source.modelSourceId);
        setDeleteTarget(null);
        setDeleteError("");
      } else {
        setDeleteError(result.error);
      }
    } finally {
      setDeleting(false);
    }
  }
  function toggleBind(source: ModelSource, nextBound: boolean) {
    pinId(source.modelSourceId);
    if (nextBound) {
      void service.bind(source.modelSourceId).then((ok) => {
        if (ok) onSourceReady?.();
      });
    } else {
      void service.unbind(source.modelSourceId);
    }
  }
  async function bindShared(sourceId: string) {
    pinId(sourceId);
    if (await service.bind(sourceId)) {
      if (adding) reset({ kind: "edit", sourceId });
      onSourceReady?.();
    }
  }

  const editingSource =
    editing !== null
      ? (allApiSources.find((source) => source.modelSourceId === editing) ?? null)
      : null;
  const canKeepApiKey = Boolean(
    editingSource && editingSource.baseUrl.trim() === draft.baseUrl.trim(),
  );
  const isEditDirty =
    !editingSource ||
    draft.name.trim() !== editingSource.name.trim() ||
    draft.baseUrl.trim() !== editingSource.baseUrl.trim() ||
    Boolean(draft.apiKey.trim());

  const summaryApiCount = sourceSummary
    ? sourceSummary.filter((source) => source.kind === "api").length
    : null;
  const boundApiCount =
    state.phase === "ready"
      ? state.sources.filter((source) => source.kind === "api").length
      : (summaryApiCount ?? 0);

  const showOfficialSegment =
    !apiKeyOnly && (officialSegment ? officialSegment.visible : Boolean(officialAccount));
  const officialSignedIn = officialSegment?.signedIn ?? false;
  const officialPending = officialSegment?.pending ?? false;
  const officialContentSource = officialSegment ? officialSegment.content : officialAccount;

  const availableTabs = useMemo(
    () =>
      apiKeyOnly
        ? (["apikey"] as AgentModelSourceTab[])
        : resolveAvailableModelSourceTabs({
            showOfficial: showOfficialSegment,
          }),
    [apiKeyOnly, showOfficialSegment],
  );

  const [handledForceToken, setHandledForceToken] = useState<number | undefined>(() =>
    forceOfficialToken && availableTabs.includes("official") ? forceOfficialToken : undefined,
  );
  const [selection, setSelection] = useState<TabSelectionState>(() => {
    const forceNow = Boolean(forceOfficialToken && availableTabs.includes("official"));
    const initialTab = resolveDefaultModelSourceTab({
      availableTabs,
      officialSignedIn,
      officialPending,
      forceOfficial: forceNow,
      boundApiCount,
    });
    return {
      tab: initialTab,
      source: forceNow ? "forced" : "default",
    };
  });
  const [mountedOfficial, setMountedOfficial] = useState(
    () => showOfficialSegment && selection.tab === "official",
  );
  const [prevReset, setPrevReset] = useState({ service, resetKey });

  const hasPendingForceOfficial =
    forceOfficialToken !== undefined && forceOfficialToken !== handledForceToken;

  if (prevReset.service !== service || prevReset.resetKey !== resetKey) {
    const forceNow = Boolean(forceOfficialToken && availableTabs.includes("official"));
    const nextDefault = resolveDefaultModelSourceTab({
      availableTabs,
      officialSignedIn,
      officialPending,
      forceOfficial: forceNow,
      boundApiCount,
    });
    setPrevReset({ service, resetKey });
    setHandledForceToken(forceNow ? forceOfficialToken : undefined);
    setSelection({
      tab: nextDefault,
      source: forceNow ? "forced" : "default",
    });
    setMountedOfficial(showOfficialSegment && nextDefault === "official");
    setEditing(null);
    setAdding(defaultAdding);
    setFormAutoFocus(defaultAdding);
    setDraft(defaultDraft);
    setNewId(crypto.randomUUID());
    setPinnedIds([]);
    setDeleteTarget(null);
    setDeleting(false);
    setDeleteError("");
    setClientFieldErrors({});
    returnFocusRef.current = null;
    pendingFocusRestoreRef.current = null;
  } else if (hasPendingForceOfficial && availableTabs.includes("official")) {
    setHandledForceToken(forceOfficialToken);
    setSelection({ tab: "official", source: "forced" });
    if (showOfficialSegment && !mountedOfficial) {
      setMountedOfficial(true);
    }
  } else if (
    !availableTabs.includes(selection.tab) &&
    !(selection.tab === "official" && (selection.source === "user" || selection.source === "forced"))
  ) {
    const fallbackTab = availableTabs[0] ?? "apikey";
    setSelection({ tab: fallbackTab, source: "fallback" });
    if (showOfficialSegment && fallbackTab === "official" && !mountedOfficial) {
      setMountedOfficial(true);
    }
  } else if (showOfficialSegment && selection.tab === "official" && !mountedOfficial) {
    setMountedOfficial(true);
  } else if (!showOfficialSegment && mountedOfficial) {
    setMountedOfficial(false);
  }

  const activeTab: AgentModelSourceTab = availableTabs.includes(selection.tab)
    ? selection.tab
    : (availableTabs[0] ?? "apikey");

  const apiSourcesKnownEmpty =
    allApiSources.length === 0 && (state.phase === "ready" || summaryApiCount === 0);
  const isImplicitEmptyAdd =
    activeTab === "apikey" && editing === null && apiSourcesKnownEmpty;
  const isApiKeyFormOpen =
    activeTab === "apikey" && (adding || editing !== null || isImplicitEmptyAdd);

  useEffect(() => {
    if (isApiKeyFormOpen || activeTab !== "apikey") return;
    const target = pendingFocusRestoreRef.current;
    if (!target) return;
    pendingFocusRestoreRef.current = null;
    if (target.kind === "edit") {
      const editButton = editButtonRefs.current.get(target.sourceId);
      if (editButton) {
        editButton.focus();
        return;
      }
    }
    addButtonRef.current?.focus();
  }, [activeTab, isApiKeyFormOpen, apiSources.length]);

  const reuseSharedBar =
    shared.length > 0 ? (
      <div className="dokod-source-reuse-bar">
        <span className="type-meta text-[var(--text-tertiary)]">
          {t("computers.management.sources.useExistingLabel")}
        </span>
        <DropdownMenu modal={false}>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="xs"
              disabled={pending}
              className="h-6 px-2 text-[11.5px] font-medium text-[var(--text-secondary)] hover:bg-[var(--background-hover)] hover:text-[var(--text-primary)]"
            >
              <span className="max-w-[200px] truncate">
                {t("computers.management.sources.selectSharedPlaceholder")}
              </span>
              <ChevronDownIcon aria-hidden size={12} />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="min-w-[220px]">
            {shared.map((source) => (
              <DropdownMenuItem
                key={source.modelSourceId}
                onSelect={() => {
                  void bindShared(source.modelSourceId);
                }}
              >
                <div className="flex min-w-0 flex-col">
                  <span className="truncate type-small font-medium text-[var(--text-primary)]">
                    {source.name}
                  </span>
                  <span className="truncate font-mono text-[11px] text-[var(--text-tertiary)]">
                    {formatSourceHost(source.baseUrl)}
                  </span>
                </div>
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    ) : null;

  const serverFormError = state.phase === "ready" ? state.error : "";
  const serverFormErrorCode = state.phase === "ready" ? state.errorCode : "";
  const effectiveFieldErrors: ModelSourceFieldErrors = {
    name:
      clientFieldErrors.name ??
      (serverFormErrorCode === "MODEL_SOURCE_NAME_INVALID" ? serverFormError : undefined),
    baseUrl:
      clientFieldErrors.baseUrl ??
      (serverFormErrorCode === "MODEL_SOURCE_BASE_URL_INVALID" ? serverFormError : undefined),
    apiKey:
      clientFieldErrors.apiKey ??
      (serverFormErrorCode === "MODEL_SOURCE_API_KEY_INVALID" ? serverFormError : undefined),
  };
  const submitError =
    serverFormError &&
    serverFormErrorCode !== "MODEL_SOURCE_NAME_INVALID" &&
    serverFormErrorCode !== "MODEL_SOURCE_BASE_URL_INVALID" &&
    serverFormErrorCode !== "MODEL_SOURCE_API_KEY_INVALID"
      ? serverFormError
      : undefined;
  const draftNameBytes = utf8ByteLength(draft.name.trim());

  const editor = (
    <ModelSourceEditor
      key={editing ?? newId}
      id={id}
      editing={editing !== null}
      canKeepApiKey={canKeepApiKey}
      dirty={isEditDirty}
      pending={pending}
      deleteDisabled={deleting}
      draft={draft}
      fieldErrors={effectiveFieldErrors}
      submitError={submitError}
      nameBytes={draftNameBytes}
      nameInputRef={nameInputRef}
      baseUrlInputRef={baseUrlInputRef}
      apiKeyInputRef={apiKeyInputRef}
      allowedProtocols={editing === null ? protocolOptions.protocols : undefined}
      allowedOpenaiWireApis={editing === null ? protocolOptions.openaiWireApis : undefined}
      autoFocus={formAutoFocus}
      beforeFields={editing === null ? reuseSharedBar : undefined}
      title={
        editing !== null
          ? t("computers.management.sources.editFormTitle")
          : apiKeyOnly
            ? undefined
            : t("computers.management.sources.addFormTitle")
      }
      onChange={(patch) => {
        setDraft((current) => ({ ...current, ...patch }));
        if ("name" in patch || "baseUrl" in patch || "apiKey" in patch) {
          setClientFieldErrors((current) => ({
            ...current,
            ...("name" in patch ? { name: undefined } : null),
            ...("baseUrl" in patch ? { baseUrl: undefined } : null),
            ...("apiKey" in patch ? { apiKey: undefined } : null),
          }));
        }
        if (state.phase === "ready" && state.error) {
          service.clearError();
        }
      }}
      onSubmit={(event) => {
        event.preventDefault();
        if (editingSource && !isEditDirty) return;
        void save();
      }}
      onCancel={() => {
        if (editing === null && (defaultAdding || !allApiSources.length) && onCancelAdding) {
          onCancelAdding();
          return;
        }
        reset(returnFocusRef.current ?? { kind: "add" });
      }}
      onDelete={editingSource ? () => openDeleteConfirm(editingSource) : undefined}
    />
  );

  const hasTabs = !apiKeyOnly && availableTabs.length > 1;
  const tabId = (tab: AgentModelSourceTab) => `${id}-tab-${tab}`;
  const panelId = (tab: AgentModelSourceTab) => `${id}-panel-${tab}`;

  const segmentItems = useMemo<SegmentBarItem<AgentModelSourceTab>[]>(() => {
    return availableTabs.map((tab) => {
      if (tab === "official") {
        return {
          id: `${id}-tab-official`,
          ariaControls: `${id}-panel-official`,
          value: "official",
          label: t("computers.management.officialAccount.title"),
          icon: (
            <StatusDot
              size="xs"
              tone={officialPending ? "blue" : officialSignedIn ? "green" : "neutral"}
              pulse={officialPending}
            />
          ),
        };
      }
      return {
        id: `${id}-tab-apikey`,
        ariaControls: `${id}-panel-apikey`,
        value: "apikey",
        label: t("computers.management.sources.apiKeyTitle"),
        count: boundApiCount > 0 ? boundApiCount : undefined,
      };
    });
  }, [
    availableTabs,
    boundApiCount,
    id,
    officialPending,
    officialSignedIn,
    t,
  ]);

  const loadErrorBanner =
    state.phase === "error" ? (
      <div className="dokod-source-error-banner">
        {state.error ? (
          <p
            role="alert"
            className="m-0 rounded-[var(--radius-control)] border border-[color-mix(in_srgb,var(--state-danger)_32%,var(--border-1))] bg-[color-mix(in_srgb,var(--state-danger)_6%,transparent)] px-3 py-2 type-meta text-[var(--state-danger)]"
          >
            {state.error}
          </p>
        ) : null}
        <div>
          <Button
            variant="ghost"
            size="xs"
            disabled={state.refreshing}
            onClick={() => void service.refreshConfiguration()}
          >
            {t("computers.management.sources.retryLoad")}
          </Button>
        </div>
      </div>
    ) : null;

  const listErrorBanner =
    state.error || state.phase === "error" ? (
      <div className="dokod-source-error-banner">
        {state.error ? (
          <p
            role="alert"
            className="m-0 rounded-[var(--radius-control)] border border-[color-mix(in_srgb,var(--state-danger)_32%,var(--border-1))] bg-[color-mix(in_srgb,var(--state-danger)_6%,transparent)] px-3 py-2 type-meta text-[var(--state-danger)]"
          >
            {state.error}
          </p>
        ) : null}
        {state.phase === "error" ? (
          <div>
            <Button
              variant="ghost"
              size="xs"
              disabled={state.refreshing}
              onClick={() => void service.refreshConfiguration()}
            >
              {t("computers.management.sources.retryLoad")}
            </Button>
          </div>
        ) : null}
      </div>
    ) : null;

  const renderSourceRow = (source: ModelSource) => {
    const isBound = bound.has(source.modelSourceId);
    const isCompatible = isApiSourceCompatibleWithModelApis(
      source,
      supportedModelApis,
    );
    return (
      <div
        key={source.modelSourceId}
        role="group"
        aria-label={source.name}
        data-bound={isBound ? "true" : "false"}
        className="dokod-source-key-item"
      >
        <button
          ref={(node) => {
            if (node) {
              editButtonRefs.current.set(source.modelSourceId, node);
            } else {
              editButtonRefs.current.delete(source.modelSourceId);
            }
          }}
          type="button"
          disabled={pending}
          className="dokod-source-key-item__info"
          aria-label={t("computers.management.sources.editAria", {
            name: source.name,
          })}
          onClick={() => edit(source)}
        >
          <ModelSourceFact title={source.baseUrl}>
            {source.name}
          </ModelSourceFact>
          <ModelSourceMeta className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 font-mono text-[11px]">
            <span className="truncate">{formatSourceHost(source.baseUrl)}</span>
            <Badge
              variant="outline"
              size="sm"
              className="h-[18px] rounded-[5px] border-[var(--surface-divider)] px-1.5 font-mono text-[10.5px] font-normal text-[var(--text-tertiary)]"
            >
              {source.protocol === "anthropic"
                ? "Anthropic"
                : source.wireApi === "chat-completions"
                  ? "Chat Completions"
                  : "Responses"}
            </Badge>
            {!isCompatible ? (
              <Badge
                variant="outline"
                size="sm"
                className="h-[18px] rounded-[5px] border-[var(--surface-divider)] px-1.5 font-sans text-[10.5px] font-normal text-[var(--text-tertiary)]"
              >
                {t("computers.management.sources.incompatibleBadge")}
              </Badge>
            ) : null}
          </ModelSourceMeta>
        </button>
        <div className="flex shrink-0 items-center gap-2">
          <Switch
            size="compact"
            checked={isBound}
            disabled={switchDisabled || (!isBound && !isCompatible)}
            aria-label={t("computers.management.sources.toggleBindAria", {
              name: source.name,
            })}
            onCheckedChange={(checked) => toggleBind(source, checked)}
          />
          <DropdownMenu modal={false}>
            <DropdownMenuTrigger asChild>
              <BareIconButton
                size="md"
                aria-label={t("computers.management.sources.moreActionsAria", {
                  name: source.name,
                })}
                title=""
                disabled={deleting}
                className="text-[var(--text-tertiary)] hover:bg-[var(--background-hover)] hover:text-[var(--text-primary)]"
              >
                <MoreHorizontalIcon aria-hidden size={14} />
              </BareIconButton>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-[140px]">
              <DropdownMenuItem
                disabled={pending}
                onSelect={() => edit(source)}
              >
                <EditIcon aria-hidden size={14} />
                <span>{t("common.actions.edit")}</span>
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                variant="destructive"
                disabled={deleting}
                onSelect={() => openDeleteConfirm(source)}
              >
                <DeleteIcon aria-hidden size={14} />
                <span>{t("common.actions.delete")}</span>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
    );
  };

  const apiKeyPanelContent = isApiKeyFormOpen ? (
    <ModelSourceFlow
      variant={editing !== null ? "form-edit" : "form-new"}
      className="flex min-h-0 flex-1 flex-col"
    >
      {loadErrorBanner}
      {editor}
    </ModelSourceFlow>
  ) : (
    <section
      className="dokod-apikey-panel"
      data-model-source-card="apikey"
      data-model-source-variant={allApiSources.length > 0 ? "apikey-list" : "apikey-empty"}
      data-active={boundApiCount > 0 ? "true" : undefined}
      aria-label={t("computers.management.sources.apiConfigLabel")}
    >
      {listErrorBanner}
      {state.phase !== "ready" && summaryApiCount === null ? (
        <div className="py-2">
          <InlineLoadingSkeleton
            label={t("computers.management.sources.loadingApiConfigs")}
          />
        </div>
      ) : (
        <div className="dokod-apikey-panel__list-wrap">
          <div className="dokod-apikey-panel__toolbar">
            <span className="dokod-apikey-panel__summary tabular-nums">
              {t("computers.management.sources.configuredSummary", {
                bound: boundApiCount,
                total: allApiSources.length,
              })}
            </span>
            <Button
              ref={addButtonRef}
              variant="outline"
              size="sm"
              disabled={pending}
              aria-label={t("computers.management.sources.addApiConfigAria")}
              onClick={startAdding}
            >
              <AddIcon aria-hidden size={14} />
              <span>{t("computers.management.sources.addShortButton")}</span>
            </Button>
          </div>
          {apiSources.length > 0 ? (
            <div className="dokod-source-key-list">
              {apiSources.map(renderSourceRow)}
            </div>
          ) : null}
          {otherAccountSources.length > 0 ? (
            <div className="dokod-source-section">
              <p className="dokod-source-section__label">
                {t("computers.management.sources.otherAccountKeysLabel")}
              </p>
              <div className="dokod-source-key-list">
                {otherAccountSources.map(renderSourceRow)}
              </div>
            </div>
          ) : null}
        </div>
      )}
    </section>
  );

  const officialContent =
    typeof officialContentSource === "function"
      ? officialContentSource({ active: activeTab === "official" })
      : officialContentSource;

  const affectedAgents = new Map<string, { label: string; computerIds: string[] }>();
  let affectedCount = 0;
  if (deleteTarget) {
    const labelOf = (agentKey: string) =>
      agentDisplayName(agentKey, undefined, catalog.directory.catalog);
    for (const [computerId, agentsMap] of Object.entries(catalog.agentsByComputer)) {
      for (const [agentKey, agentState] of Object.entries(agentsMap)) {
        // This Agent's own bindings are read directly; its projection can still miss a new one.
        const boundHere =
          computerId === service.computerId &&
          agentKey === service.agentKey &&
          bound.has(deleteTarget.modelSourceId);
        if (
          boundHere ||
          agentState.sourceSummary.some(
            (item) => item.modelSourceId === deleteTarget.modelSourceId,
          )
        ) {
          affectedCount += 1;
          const affected = affectedAgents.get(agentKey);
          if (affected) affected.computerIds.push(computerId);
          else affectedAgents.set(agentKey, { label: labelOf(agentKey), computerIds: [computerId] });
        }
      }
    }
  }

  return (
    <div
      className="dokod-agent-sources-shell"
      aria-label={t("computers.management.sources.ariaLabel")}
    >
      {hasTabs ? (
        <div className="dokod-agent-config-dialog__tabs">
          <SegmentBar<AgentModelSourceTab>
            role="tablist"
            width="equal"
            className="dokod-agent-source-tabs w-full"
            ariaLabel={t("computers.management.drawer.sourceTabsAria")}
            value={activeTab}
            onValueChange={(nextTab) => {
              if (nextTab !== "apikey") {
                setFormAutoFocus(false);
              }
              setSelection({ tab: nextTab, source: "user" });
            }}
            segments={segmentItems}
          />
        </div>
      ) : null}

      {showOfficialSegment && mountedOfficial ? (
        <div
          id={hasTabs ? panelId("official") : undefined}
          role={hasTabs ? "tabpanel" : undefined}
          aria-labelledby={hasTabs ? tabId("official") : undefined}
          hidden={activeTab !== "official"}
          data-source-tab="official"
          className="dokod-agent-config-dialog__stage"
        >
          {officialContent}
        </div>
      ) : null}

      {activeTab === "apikey" ? (
        <div
          id={hasTabs ? panelId("apikey") : undefined}
          role={hasTabs ? "tabpanel" : undefined}
          aria-labelledby={hasTabs ? tabId("apikey") : undefined}
          data-source-tab="apikey"
          data-flush={isApiKeyFormOpen ? "true" : undefined}
          className="dokod-agent-config-dialog__stage"
        >
          {apiKeyPanelContent}
        </div>
      ) : null}

      <ConfirmationDialog
        layer="nested"
        open={deleteTarget !== null}
        onOpenChange={(open) => {
          if (!open && !deleting) {
            setDeleteTarget(null);
            setDeleteError("");
          }
        }}
        title={
          deleteTarget
            ? t("computers.management.sources.deleteConfirmTitle", {
                name: deleteTarget.name,
              })
            : ""
        }
        description={
          affectedCount > 0
            ? t("computers.management.sources.deleteConfirmImpact", { count: affectedCount })
            : t("computers.management.sources.deleteConfirmDesc")
        }
        cancelLabel={t("common.actions.cancel")}
        confirmLabel={t("common.actions.delete")}
        tone="destructive"
        confirmBusy={deleting}
        onConfirm={() => {
          if (!deleteTarget || deleting) return;
          void remove(deleteTarget);
        }}
      >
        {affectedCount > 0 || deleteError ? (
          <div className="dokod-source-delete-body">
            {affectedCount > 0 ? (
              <ModelSourceDeleteImpact
                agents={[...affectedAgents].map(([agentKey, affected]) => ({ agentKey, ...affected }))}
              />
            ) : null}
            {deleteError ? (
              <p role="alert" className="dokod-source-delete-error">
                {deleteError}
              </p>
            ) : null}
          </div>
        ) : null}
      </ConfirmationDialog>
    </div>
  );
}

/**
 * Opens straight into creating or binding an API Key for one Agent. Its callers live inside a
 * settings dialog, so it stacks on the nested dialog layer instead of the panel layer below them.
 */
export function AgentApiKeyDialog({
  open,
  onOpenChange,
  service,
  account,
  onSourceReady,
}: {
  open: boolean;
  onOpenChange(open: boolean): void;
  service: AgentSourcesService;
  account: AgentManagementService;
  onSourceReady?: () => void;
}) {
  const { t } = useDokodI18n();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        layer="nested"
        closeLabel={t("common.actions.close")}
        className="dokod-dialog flex max-h-[min(86dvh,760px)] flex-col gap-0 overflow-hidden p-0 sm:max-w-[520px] max-[641px]:p-0"
      >
        <DialogHeader className="shrink-0 border-b border-[var(--border-1)] px-5 py-4 pr-14">
          <DialogTitle>{t("common.chat.modelPicker.apiKeyPromptTitle")}</DialogTitle>
          <DialogDescription>
            {t("common.chat.modelPicker.apiKeyPromptDescription")}
          </DialogDescription>
        </DialogHeader>
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          {open ? (
            <AgentModelSources
              service={service}
              account={account}
              apiKeyOnly
              defaultAdding
              onSourceReady={() => {
                onSourceReady?.();
                onOpenChange(false);
              }}
              onCancelAdding={() => onOpenChange(false)}
            />
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  );
}
