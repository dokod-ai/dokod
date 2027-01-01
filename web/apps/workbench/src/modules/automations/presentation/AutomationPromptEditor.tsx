import { useMemo } from "react";
import { useSnapshot } from "valtio";
import { useService } from "@dokod/infra/di";
import {
  AgentPromptComposer,
  type PromptComposerLabels,
} from "../../../shared/chat/PromptEditor";
import { useComposerImagePreview } from "../../../shared/chat/useComposerImagePreview";
import { useDokodI18n } from "../../../i18n";
import { IAgentWorkbench } from "../../agent/contract";
import {
  composerThreadCatalog,
  useComposerExtensionMentions,
  useComposerSlashCommands,
} from "../../agent/presentation";
import { useAutomations } from "./shared";

export function AutomationPromptEditor() {
  const { t } = useDokodI18n();
  const { state, service } = useAutomations();
  const workbench = useService(IAgentWorkbench);
  const directory = useSnapshot(workbench.store);
  const draft = state.draft!;
  const { canPreviewAttachment, onPreviewAttachment, onPreloadAttachmentPreview } =
    useComposerImagePreview(state.attachments, {
      resolveLocalFile: (id) => service.localAttachmentFile?.(id),
    });
  const slashCommands = useComposerSlashCommands();
  const {
    catalog: extensionCatalog,
  } = useComposerExtensionMentions();
  const threadCatalog = useMemo(
    () => composerThreadCatalog(workbench, directory),
    [directory.error, directory.loading, workbench],
  );
  const driveCatalog = useMemo(
    () => ({
      loading: directory.driveItemsLoading,
      error: directory.driveItemsError,
      onOpen: () => void workbench.refreshDriveItems(""),
      onSearch: (query: string) => void workbench.refreshDriveItems(query),
      onRefresh: () => void workbench.refreshDriveItems(),
    }),
    [directory.driveItemsError, directory.driveItemsLoading, workbench],
  );
  const composerLabels = useMemo<PromptComposerLabels>(
    () => ({
      input: t("automations.promptComposer.input"),
      placeholder: t("automations.promptComposer.placeholder"),
      attach: t("automations.promptComposer.attach"),
      send: t("automations.promptComposer.send"),
      sending: t("automations.promptComposer.sending"),
      cancel: t("automations.promptComposer.cancel"),
      removeAttachment: (name) =>
        t("automations.promptComposer.removeAttachment", { name }),
      attachmentStatus: (status) =>
        ({
          uploading: "",
          ready: "",
          failed: t("automations.promptComposer.uploadFailed"),
        })[status] ?? status,
    }),
    [t],
  );
  return (
    <AgentPromptComposer
      contentScopeKey={`automation:${draft.key}`}
      layout="dock"
      controlsPlacement="prompt-input"
      showAction={false}
      submitOnEnter={false}
      value={draft.prompt}
      onChange={(value) => service.changeDraft({ prompt: value })}
      onFiles={(files) => void service.addFiles(files)}
      longPasteAsText
      onRemoveAttachment={(id) => service.removeAttachment(id)}
      canPreviewAttachment={canPreviewAttachment}
      onPreviewAttachment={onPreviewAttachment}
      onPreloadAttachmentPreview={onPreloadAttachmentPreview}
      attachments={state.attachments}
      disabled={state.saving}
      threadCatalog={threadCatalog}
      driveCatalog={driveCatalog}
      extensionCatalog={extensionCatalog}
      slashCommands={slashCommands}
      labels={composerLabels}
    />
  );
}
