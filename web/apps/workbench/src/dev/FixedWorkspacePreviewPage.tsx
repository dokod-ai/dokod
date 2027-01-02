import "../modules/assistant/presentation/assistant.css";
import { useCallback, useEffect, useMemo, useState } from "react";
import { SegmentBar } from "@dokod/ui-system/components/segment-bar";
import { Toaster, toast } from "@dokod/ui-system/components/sonner";
import type { DokodApplication } from "../app/runtime";
import { AccountPageShell } from "../host/AccountPageShell";
import { finishBootLoader } from "../host/bootLoader";
import { useDokodI18n } from "../i18n";
import { AssistantEmptyOpening } from "../modules/assistant/presentation/AssistantEmptyOpening";
import { AssistantHomeLayout } from "../modules/assistant/presentation/AssistantHomeLayout";
import { AgentComposerDock, AgentTimelineViewport } from "../shared/chat/ChatLayout";
import { AgentPromptComposer, type PromptComposerAttachment } from "../shared/chat/PromptEditor";
import type {
  PromptComputerCatalog,
  PromptComputerMention,
  PromptComputerTaskCountProps,
} from "../shared/chat/promptTypes";
import { mockTaskCount, useMockFolderSource, type MockClient } from "./mockFolderSource";

function MockTaskCount({ computerId }: PromptComputerTaskCountProps) {
  const { t } = useDokodI18n();
  const count = mockTaskCount(computerId);
  return count > 0 ? (
    <span className="ms-auto shrink-0 whitespace-nowrap pe-1.5 text-xs tabular-nums text-[var(--text-tertiary)]">
      {t("assistant.matters.taskCount", { count })}
    </span>
  ) : null;
}

type Theme = "light" | "dark";

/**
 * Development only: the signed-out home with its real composer and `/` palette, on made-up
 * computers and folders. Sending only shows a toast.
 */
export function FixedWorkspacePreviewPage({ application }: { application: DokodApplication }) {
  const { t, locale, setLocale } = useDokodI18n();
  const [client, setClient] = useState<MockClient>("mac");
  const [theme, setTheme] = useState<Theme>(() =>
    new URLSearchParams(window.location.search).get("theme") === "dark" ? "dark" : "light",
  );
  const [value, setValue] = useState("");
  const [attachments, setAttachments] = useState<readonly PromptComposerAttachment[]>([]);
  useEffect(() => finishBootLoader({ immediate: true }), []);
  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
  }, [theme]);

  const statusLabel = useCallback(
    (status: PromptComputerMention["status"]) =>
      status === "offline"
        ? t("common.commandPalette.sources.offline")
        : status === "paused"
          ? t("agent.backgroundTasks.paused")
          : status === "starting"
            ? t("common.status.starting")
            : undefined,
    [t],
  );
  const { computers, source } = useMockFolderSource(client, statusLabel);
  const computerCatalog: PromptComputerCatalog = {
    items: computers,
    TaskCount: MockTaskCount,
    folders: source,
    onOpenPreferences: () => toast("预览里不打开电脑偏好设置"),
  };
  const labels = useMemo(
    () => ({
      input: t("assistant.composer.inputLabel"),
      placeholder: t("assistant.composer.signedOutPlaceholder"),
      attach: t("assistant.composer.attach"),
      send: t("assistant.composer.send"),
      sending: t("assistant.composer.sending"),
      cancel: t("assistant.composer.cancel"),
      removeAttachment: (name: string) => t("assistant.composer.removeAttachment", { name }),
      attachmentStatus: () => "",
    }),
    [t],
  );

  return (
    <>
      <AccountPageShell application={application} surface="home" onNavigateSurface={() => {}}>
        <AssistantHomeLayout hideRightRail inbox={null} tasks={null}>
          <AgentTimelineViewport>
            <AssistantEmptyOpening resetKey="fixed-workspace-preview" signedOut disabled />
          </AgentTimelineViewport>
          <AgentComposerDock>
            <AgentPromptComposer
              layout="dock"
              controlsPlacement="prompt-input"
              composerLayout="two-row"
              showPaletteTriggers
              computerCatalog={computerCatalog}
              value={value}
              onChange={setValue}
              onSend={() => {
                toast("预览不会真的发送");
                setValue("");
                setAttachments([]);
                return true;
              }}
              onFiles={(files) =>
                setAttachments((current) => [
                  ...current,
                  ...files.map((file) => ({
                    id: crypto.randomUUID(),
                    name: file.name,
                    status: "ready",
                  })),
                ])
              }
              onRemoveAttachment={(id) =>
                setAttachments((current) => current.filter((item) => item.id !== id))
              }
              attachments={attachments}
              labels={labels}
            />
          </AgentComposerDock>
        </AssistantHomeLayout>
      </AccountPageShell>
      <div
        // Inline, since Tailwind does not scan this folder. The signed-out sidebar is empty here.
        style={{
          position: "fixed",
          left: 12,
          top: 72,
          zIndex: "var(--z-workbench-chrome)",
          width: 168,
          display: "grid",
          justifyItems: "start",
          gap: 8,
          padding: 8,
          border: "1px solid var(--border-1)",
          borderRadius: "var(--radius-card)",
          color: "var(--text-tertiary)",
          fontSize: 12,
        }}
        data-testid="preview-controls"
      >
        <span>预览开关（模拟数据）</span>
        <SegmentBar
          size="compact"
          width="auto"
          ariaLabel="客户端"
          value={client}
          onValueChange={setClient}
          segments={[
            { value: "mac", label: "Mac 客户端" },
            { value: "web", label: "网页版" },
          ]}
        />
        <SegmentBar
          size="compact"
          width="auto"
          ariaLabel="外观"
          value={theme}
          onValueChange={setTheme}
          segments={[
            { value: "light", label: "浅色" },
            { value: "dark", label: "深色" },
          ]}
        />
        <SegmentBar
          size="compact"
          width="auto"
          ariaLabel="语言"
          value={locale === "zh-CN" ? "zh-CN" : "en"}
          onValueChange={(next: "zh-CN" | "en") => void setLocale(next)}
          segments={[
            { value: "zh-CN", label: "中" },
            { value: "en", label: "EN" },
          ]}
        />
      </div>
      <Toaster offset={{ top: 72 }} />
    </>
  );
}
