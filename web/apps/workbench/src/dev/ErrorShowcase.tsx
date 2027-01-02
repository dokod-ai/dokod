import { useEffect, useState, type ReactNode } from "react";
import { Button } from "@dokod/ui-system/components/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@dokod/ui-system/components/card";
import { DialogFooter } from "@dokod/ui-system/components/dialog";
import { ErrorState, type ErrorScene } from "@dokod/ui-system/components/error-state";
import { FormField } from "@dokod/ui-system/components/form-field";
import { Input } from "@dokod/ui-system/components/input";
import { ReasoningLevelPicker } from "@dokod/ui-system/components/reasoning-level-picker";
import { SegmentBar } from "@dokod/ui-system/components/segment-bar";
import { Switch } from "@dokod/ui-system/components/switch";
import { toast } from "@dokod/ui-system/components/sonner";
import {
  getDokodLocale,
  persistDokodLocale,
  readStoredDokodLocale,
  setDokodLocale,
  useDokodI18n,
  type DokodLocale,
} from "../i18n";
import { FloatingNotice, PreviewNotice, SlowPageNotice } from "../modules/web-preview/presentation/PreviewPanelChrome";
import { NoticeBanner } from "../shared/NoticeBanner";
import { ErrorStateAction, WorkbenchError } from "../shared/WorkbenchError";
import { UserFileAttachmentCard } from "../shared/chat/UserFileAttachmentCard";
import "../shared/chat/chat.css";

type Length = "short" | "long";
type Group = "all" | "part" | "whole" | "form";

const WIDTHS = ["240", "320", "480", "720"] as const;

const sampleText = {
  zh: {
    short: "网络连接已断开，请重试。",
    long: 'rpc error: code = Unavailable desc = upstream connect error or disconnect/reset before headers. {"endpoint":"https://preview.example.com/v1/threads/8f2b6c1e9a4d4f0c8b7e2d5a1c3f6e90","request_id":"req_demo_7Qm2XvT9","reason":"UPSTREAM_CONNECTION_TERMINATED"}',
    field: "名称不能为空",
    fieldLong: "地址 https://preview.example.com/a/very/long/path/that/never/breaks/8f2b6c1e9a4d4f0c8b7e2d5a 无法访问，请检查后再提交",
    submit: "没有保存，请重试。",
    subtitle: "每天把重要消息整理成一条",
    message: "已有的内容仍可阅读和操作。",
    fileName: "季度复盘与下一阶段计划.xlsx",
  },
  en: {
    short: "The network connection was lost. Try again.",
    long: 'rpc error: code = Unavailable desc = upstream connect error or disconnect/reset before headers. {"endpoint":"https://preview.example.com/v1/threads/8f2b6c1e9a4d4f0c8b7e2d5a1c3f6e90","request_id":"req_demo_7Qm2XvT9","reason":"UPSTREAM_CONNECTION_TERMINATED"}',
    field: "Enter a name",
    fieldLong: "https://preview.example.com/a/very/long/path/that/never/breaks/8f2b6c1e9a4d4f0c8b7e2d5a can't be reached. Check the address and submit again",
    submit: "Your changes weren't saved. Try again.",
    subtitle: "Collects each day's important messages in one digest",
    message: "What is already here stays readable and usable.",
    fileName: "Quarterly review and next steps.xlsx",
  },
} as const;

function Sample({ name, children }: { name: string; children: ReactNode }) {
  return (
    <section className="flex w-full min-w-0 shrink-0 flex-col gap-1.5">
      <h4 className="m-0 type-meta text-[var(--text-tertiary)]">{name}</h4>
      {children}
    </section>
  );
}

const frame = "min-w-0 shrink-0 rounded-[var(--radius-card)] border border-[var(--border-1)] bg-[var(--background-fronted)]";

/** Inline, because styles.css leaves this folder out of the class scan. */
const overlayFrame = { height: 208 };

/** The preview panel clips at its edge, so the notice inside has to scroll by itself, also when the panel is low. */
const previewFrames = [
  { height: 288, zh: "文件预览失败", en: "File preview failed" },
  { height: 168, zh: "文件预览失败，面板很矮", en: "File preview failed in a low panel" },
] as const;

/** Shows a language here only: what this browser keeps for Workbench stays as it was. */
async function previewLocale(next: DokodLocale) {
  const kept = readStoredDokodLocale() ?? getDokodLocale();
  await setDokodLocale(next);
  persistDokodLocale(kept);
}

/**
 * Every shape a failure takes in Workbench, drawn by the components the product uses. All of it is fixed sample
 * data: nothing here sends a request.
 */
export function ErrorShowcase({ dark, onDarkChange }: { dark: boolean; onDarkChange(next: boolean): void }) {
  const { t, locale } = useDokodI18n();
  const [width, setWidth] = useState<(typeof WIDTHS)[number]>("480");
  const [length, setLength] = useState<Length>("short");
  const [group, setGroup] = useState<Group>("all");
  const [scene, setScene] = useState<ErrorScene>("document");
  const [slowShown, setSlowShown] = useState(true);
  const [noteShown, setNoteShown] = useState(true);

  // Leaving for another Workbench page in the same tab goes back to the kept language.
  useEffect(
    () => () => {
      const kept = readStoredDokodLocale();
      if (kept && kept !== getDokodLocale()) void setDokodLocale(kept);
    },
    [],
  );

  const zh = locale.startsWith("zh");
  const label = (chinese: string, english: string) => (zh ? chinese : english);
  const text = zh ? sampleText.zh : sampleText.en;
  const long = length === "long";
  const error = text[length];
  const done = () => toast.success(label("已点击，仅演示", "Clicked. This is only a demo"));
  const shows = (...groups: Group[]) => group === "all" || groups.includes(group);

  return (
    <Card data-testid="error-showcase">
      <CardHeader>
        <p className="type-eyebrow text-[var(--text-tertiary)]">ERRORS / 09</p>
        <CardTitle>{label("异常提示", "Errors")}</CardTitle>
        <CardDescription>
          {label(
            "真实组件加固定示例数据，不发送任何请求。语言开关只影响本页预览，不改工作台保存的语言。",
            "Real components with fixed sample data. Nothing is requested. The language switch only affects this page; the saved Workbench language stays.",
          )}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex min-w-0 flex-col gap-5">
        <div className="flex flex-wrap items-center gap-2">
          <SegmentBar
            ariaLabel={label("语言", "Language")}
            size="compact"
            width="auto"
            value={zh ? "zh-CN" : "en"}
            segments={[
              { value: "zh-CN", label: "中文" },
              { value: "en", label: "English" },
            ]}
            onValueChange={(next) => void previewLocale(next === "en" ? "en" : "zh-CN")}
          />
          <SegmentBar
            ariaLabel={label("深浅色", "Theme")}
            size="compact"
            width="auto"
            value={dark ? "dark" : "light"}
            segments={[
              { value: "light", label: label("浅色", "Light") },
              { value: "dark", label: label("深色", "Dark") },
            ]}
            onValueChange={(next) => onDarkChange(next === "dark")}
          />
          <SegmentBar
            ariaLabel={label("宽度", "Width")}
            size="compact"
            width="auto"
            value={width}
            segments={WIDTHS.map((value) => ({ value, label: value }))}
            onValueChange={(next) => setWidth(next as (typeof WIDTHS)[number])}
          />
          <SegmentBar
            ariaLabel={label("错误长短", "Error length")}
            size="compact"
            width="auto"
            value={length}
            segments={[
              { value: "short", label: label("短错误", "Short") },
              { value: "long", label: label("长错误", "Long") },
            ]}
            onValueChange={(next) => setLength(next as Length)}
          />
          <SegmentBar
            ariaLabel={label("场景", "Cases")}
            size="compact"
            width="auto"
            value={group}
            segments={[
              { value: "all", label: label("全部", "All") },
              { value: "part", label: label("局部", "Part") },
              { value: "whole", label: label("整块", "Whole") },
              { value: "form", label: label("表单", "Form") },
            ]}
            onValueChange={(next) => setGroup(next as Group)}
          />
          <SegmentBar
            ariaLabel={label("插画", "Drawing")}
            size="compact"
            width="auto"
            value={scene}
            segments={[
              { value: "mail", label: label("信件", "Mail") },
              { value: "document", label: label("文档", "Document") },
              { value: "chat", label: label("对话", "Chat") },
            ]}
            onValueChange={(next) => setScene(next as ErrorScene)}
          />
        </div>

        <div className="flex max-w-full min-w-0 flex-col gap-5" style={{ width: `${width}px` }}>
          {shows("part") ? (
            <>
              <Sample name={label("网页加载慢", "Slow page")}>
                <div className={`${frame} relative overflow-hidden`} style={overlayFrame}>
                  <p className="m-0 p-3 type-small text-[var(--text-secondary)]">{text.message}</p>
                  {slowShown ? (
                    <SlowPageNotice onReload={done} onOpenExternal={done} onDismiss={() => setSlowShown(false)} />
                  ) : (
                    <Button className="ml-3" size="xs" variant="outline" onClick={() => setSlowShown(true)}>
                      {label("重新显示", "Show again")}
                    </Button>
                  )}
                </div>
              </Sample>
              <Sample name={label("列表刷新失败，旧内容还在", "List refresh failed, old content stays")}>
                <div className={`${frame} p-3`}>
                  <WorkbenchError
                    scene={scene}
                    title={t("assistant.outputsRail.refreshFailed")}
                    message={error}
                    onRetry={done}
                  />
                  <p className="m-0 mt-3 border-t border-[var(--border-1)] pt-3 type-small">{text.message}</p>
                </div>
              </Sample>
              <Sample name={label("对话历史没有加载出来", "Conversation history didn't load")}>
                <WorkbenchError
                  scene="chat"
                  message={error}
                  retryLabel={t("agent.conversation.reload")}
                  onRetry={done}
                />
              </Sample>
              <Sample name={label("正在重试", "Retry under way")}>
                <WorkbenchError layout="compact" scene={scene} message={error} retrying onRetry={done} />
              </Sample>
              <Sample name={label("输入框上方的提示", "Notice over the composer")}>
                <NoticeBanner className="chat-recovery" tone="danger" icon={null} required>
                  <WorkbenchError
                    layout="compact"
                    className="flex-[1_1_180px]"
                    scene="chat"
                    message={error}
                    onRetry={done}
                  />
                </NoticeBanner>
              </Sample>
              <Sample name={label("截图批注失败", "Annotation failed")}>
                <div className={`${frame} relative overflow-hidden`} style={overlayFrame}>
                  {noteShown ? (
                    <FloatingNotice closeLabel={t("common.actions.close")} onClose={() => setNoteShown(false)}>
                      <WorkbenchError live="status" message={error} />
                    </FloatingNotice>
                  ) : (
                    <Button className="m-3" size="xs" variant="outline" onClick={() => setNoteShown(true)}>
                      {label("重新显示", "Show again")}
                    </Button>
                  )}
                </div>
              </Sample>
              <Sample name={label("工具详情没有加载出来", "Tool details didn't load")}>
                <WorkbenchError
                  layout="compact"
                  title={t("common.chat.tool.loadDetailsFailed")}
                  message={error}
                  onRetry={done}
                />
              </Sample>
              <Sample name={label("历史附件", "Earlier attachment")}>
                <UserFileAttachmentCard name={text.fileName} status="error" error={error} onRetry={done} />
              </Sample>
              <Sample name={label("余额刷新失败", "Balance refresh failed")}>
                <WorkbenchError message={t("accountCenter.stale")} onRetry={done} />
              </Sample>
            </>
          ) : null}

          {shows("whole") ? (
            <>
              <Sample name={label("整块内容失败", "A whole surface failed")}>
                <div className={`${frame} grid min-h-64`}>
                  <WorkbenchError layout="block" scene={scene} message={error} onRetry={done} />
                </div>
              </Sample>
              {previewFrames.map((panel) => (
                <Sample key={panel.height} name={label(panel.zh, panel.en)}>
                  <div className={`${frame} overflow-hidden`} style={{ height: panel.height }}>
                    <PreviewNotice alert message={error} onReload={done} onOpenExternal={done} onDownload={done} />
                  </div>
                </Sample>
              ))}
              <Sample name={label("页面出错", "The page broke")}>
                <div className={`${frame} grid min-h-64`}>
                  <WorkbenchError
                    layout="block"
                    title={t("common.errorPage.runtimeTitle")}
                    message={t("common.errorPage.runtimeDescription")}
                    detail={long ? error : undefined}
                    retryLabel={t("common.errorPage.reload")}
                    onRetry={done}
                  />
                </div>
              </Sample>
              <Sample name={label("三种插画", "The three drawings")}>
                <div className={`${frame} flex flex-wrap`}>
                  {(["mail", "document", "chat"] as const).map((name) => (
                    <ErrorState
                      key={name}
                      layout="block"
                      live="off"
                      scene={name}
                      className="w-auto flex-[1_1_9rem]"
                      title={name}
                    />
                  ))}
                </div>
              </Sample>
            </>
          ) : null}

          {shows("form") ? (
            <>
              <Sample name={label("设置没有保存", "A setting wasn't saved")}>
                <div className="flex items-start justify-between gap-4">
                  <div className="min-w-0 flex-1">
                    <p className="m-0 type-small-strong">{text.subtitle}</p>
                    <WorkbenchError layout="compact" className="mt-1.5" message={long ? text.long : text.submit} />
                  </div>
                  <Switch aria-label={text.subtitle} checked={false} onCheckedChange={done} />
                </div>
              </Sample>
              <Sample name={label("字段校验与提交失败", "Field check and failed submit")}>
                <form
                  className={`${frame} flex flex-col gap-3 p-3`}
                  onSubmit={(event) => {
                    event.preventDefault();
                    done();
                  }}
                >
                  <FormField
                    label={label("名称", "Name")}
                    htmlFor="error-showcase-name"
                    error={long ? text.fieldLong : text.field}
                  >
                    <Input id="error-showcase-name" aria-invalid defaultValue="" />
                  </FormField>
                  <WorkbenchError layout="compact" message={long ? text.long : text.submit} />
                  <DialogFooter>
                    <Button type="submit">{t("common.actions.save")}</Button>
                  </DialogFooter>
                </form>
              </Sample>
              <Sample name={label("选项没有加载出来", "Options didn't load")}>
                <ReasoningLevelPicker
                  modelId="error-showcase"
                  options={[]}
                  value={null}
                  error={text.short}
                  onRetry={done}
                  onValueChange={done}
                  labels={{
                    ariaLabel: label("推理强度", "Reasoning effort"),
                    placeholder: label("选择推理强度", "Choose an effort"),
                    empty: label("没有可选档位", "No levels"),
                    retry: t("common.actions.retry"),
                    saving: t("common.actions.saving"),
                    singleOptionHint: "",
                  }}
                />
              </Sample>
              <Sample name={label("需要重新连接", "Needs a new connection")}>
                <WorkbenchError message={t("assistant.inbox.pullRequestDetail.errorReconnect")}>
                  <ErrorStateAction onClick={done}>{t("assistant.inbox.reconnectAction")}</ErrorStateAction>
                </WorkbenchError>
              </Sample>
            </>
          ) : null}
        </div>
      </CardContent>
    </Card>
  );
}
