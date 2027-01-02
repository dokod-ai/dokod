import { useEffect, useState } from "react";
import { AgentWorkingIndicator, type AgentWorkingVariant } from "@dokod/ui-system/components/agent-working-indicator";
import { Badge } from "@dokod/ui-system/components/badge";
import { Button } from "@dokod/ui-system/components/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@dokod/ui-system/components/card";
import { Checkbox } from "@dokod/ui-system/components/checkbox";
import { CopyStateIcon } from "@dokod/ui-system/components/copy-feedback";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@dokod/ui-system/components/dialog";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyIllo,
  EmptyMedia,
  EmptyTitle,
} from "@dokod/ui-system/components/empty";
import { FilterChips } from "@dokod/ui-system/components/filter-chips";
import { FormField, fieldTriggerClassName } from "@dokod/ui-system/components/form-field";
import { ConfirmPopover } from "../shared/ConfirmPopover";
import { useCopyFeedback } from "../shared/useCopyFeedback";
import { ChatInlineChoiceButton } from "../shared/chat/ChatInlineChoiceButton";
import { InteractiveCard } from "../shared/chat/InteractiveCard";
import { QuestionOptionCopy } from "../shared/chat/QuestionOptionCopy";
import { messageCopyFeedback } from "../shared/chat/MessageActionTooltip";
import { ReasoningDialPicker } from "../shared/chat/ReasoningDial";
import { Input } from "@dokod/ui-system/components/input";
import { MentionPill } from "@dokod/ui-system/components/mention-pill";
import { PageHeader } from "@dokod/ui-system/components/page-header";
import { Progress } from "@dokod/ui-system/components/progress";
import {
  ReasoningLevelPicker,
  type ReasoningLevelOption,
  type ReasoningLevelPresentation,
} from "@dokod/ui-system/components/reasoning-level-picker";
import {
  ReasoningTrace,
  type ReasoningTraceStep,
} from "@dokod/ui-system/components/reasoning-trace";
import { SearchInput } from "@dokod/ui-system/components/search-input";
import { SegmentBar } from "@dokod/ui-system/components/segment-bar";
import { Separator } from "@dokod/ui-system/components/separator";
import { SettingRow } from "@dokod/ui-system/components/setting-row";
import { Toaster, toast } from "@dokod/ui-system/components/sonner";
import { StatusBadge } from "@dokod/ui-system/components/status-badge";
import { Switch } from "@dokod/ui-system/components/switch";
import { ThemeSwitch } from "@dokod/ui-system/components/theme-switch";
import {
  StackedNotifications,
  type StackedNotificationItem,
} from "@dokod/ui-system/expressive/stacked-notifications";
import {
  DokodMotionProvider,
  EXPRESSIVE_HUES,
  getExpressiveHueTokens,
  type ExpressiveHue,
} from "@dokod/ui-system/motion";
import { SparklesLinedIcon } from "@dokod/ui-system/icons/linear-icons";
import { bootstrapArtifactIconUrls } from "@dokod/ui-system/icons/icon-assets";
import {
  ArrowRightIcon,
  AtLinedIcon,
  CheckIcon,
  CopyIcon,
  DownloadIcon,
  EyeIcon,
  HandBotLinedIcon,
  LarkBrandIcon,
  LockFilledIcon,
  NavAgentsIcon,
  RecentLinedIcon,
  ReplyIcon,
  RotateCcwIcon,
  SlackBrandIcon,
  SlidersLinedIcon,
  TaskIcon,
  TelegramBrandIcon,
  VolumeOffIcon,
  VolumeOnIcon,
} from "@dokod/ui-system/icons/system-icons";
import { RunningBars } from "../shared/RunningBars";
import { QuickTooltip } from "../shared/QuickTooltip";
import { WorkbenchError } from "../shared/WorkbenchError";
import {
  UI_SOUND_EFFECTS,
  isUiSoundEnabled,
  playUiSound,
  setUiSoundEnabled,
  type UiSoundEffect,
} from "@dokod/ui-system/sound";
import { finishBootLoader } from "../host/bootLoader";
import { ErrorShowcase } from "./ErrorShowcase";

const EXPRESSIVE_HUE_META: Record<
  ExpressiveHue,
  { zh: string; hexLight: string; role: string }
> = {
  blue: { zh: "电光钴蓝", hexLight: "#3D7BFF", role: "主序列 --viz-1 / 对话占比" },
  orchid: { zh: "明快兰紫", hexLight: "#D77BF2", role: "序列 --viz-2 / 文件与模型" },
  orange: { zh: "柑橘信号橙", hexLight: "#FF7A1A", role: "序列 --viz-3 / 工具调用" },
  amber: { zh: "阳光明黄", hexLight: "#FFBE1A", role: "序列 --viz-4 / 系统提示" },
  green: { zh: "鲜活苹果绿", hexLight: "#34C759", role: "序列 --viz-5 / 记忆与成功" },
  lemon: { zh: "高亮柠檬黄", hexLight: "#FFE23D", role: "序列 --viz-6 / 峰值高亮" },
  red: { zh: "精准警示红", hexLight: "#E5484D", role: "状态异常 / 唯一警示红" },
};

const INITIAL_NOTIFICATIONS: readonly StackedNotificationItem[] = [
  {
    id: "n-1",
    tone: "error",
    title: "沙箱构建配额即将触顶",
    description: "当前项目已使用 92% 并发额度，可一键扩容",
    actionLabel: "扩容",
    timeLabel: "刚刚",
  },
  {
    id: "n-2",
    tone: "info",
    title: "新成员加入协作项目",
    description: "已同步共享工作区权限与 UI 规范文档",
    timeLabel: "2 分钟前",
  },
  {
    id: "n-3",
    tone: "success",
    title: "PR #1172 自动检查通过",
    description: "18 个前端工作区构建与门禁全部通过",
    timeLabel: "6 分钟前",
  },
  {
    id: "n-4",
    tone: "warning",
    title: "扩展镜像存在新版本",
    description: "建议在空闲窗口平滑升级沙箱服务",
    timeLabel: "14 分钟前",
  },
];

const DEMO_REASONING_MODELS: Record<
  string,
  {
    name: string;
    defaultValue: string | null;
    options: readonly ReasoningLevelOption[];
  }
> = {
  "compact-3": {
    name: "dokod-pro (3 档短标签)",
    defaultValue: "medium",
    options: [
      { value: "low", label: "低" },
      { value: "medium", label: "中" },
      { value: "high", label: "高" },
    ],
  },
  "detailed-5": {
    name: "dokod-reasoner (5 档含说明)",
    defaultValue: "balanced",
    options: [
      { value: "minimal", label: "极速", description: "直接输出，不展开长推理链" },
      { value: "low", label: "轻量", description: "适合简单代码检索与问答" },
      { value: "balanced", label: "标准", description: "默认综合档位，兼顾速度与准确度" },
      { value: "high", label: "深度", description: "多步骤架构分析与复杂排障" },
      {
        value: "max",
        label: "极限 (未授权)",
        disabled: true,
        disabledReason: "当前账号套餐未开通该档位",
      },
    ],
  },
  "single-1": {
    name: "dokod-fast (单档只读)",
    defaultValue: "standard",
    options: [{ value: "standard", label: "自动标准" }],
  },
  "empty-0": {
    name: "dokod-lite (不支持手动调节)",
    defaultValue: null,
    options: [],
  },
};

const TRACE_STEPS: readonly ReasoningTraceStep[] = [
  { id: "s1", text: "读取当前工作区 Token 权威源与双主题三块同步配置" },
  { id: "s2", text: "校验现代国际主义纯平表面、1px 细边与 5/7/8/10/12px 同心圆角" },
  { id: "s3", text: "应用低阻尼响应与 Bencho 风格弹性微交互曲线" },
  { id: "s4", text: "验证无障碍键盘焦点、200% 缩放与减少动态效果降级" },
];

type ViewportPreset = "full" | "768" | "360";

const sampleMessage = "最新的提交都是干啥的";
const sampleCode = `export async function rollOutCanary(lane = "ppe-q3-launch") {
  const gate = await verifyVisualParity({ theme: "all", zeroBorder: true });
  if (!gate.ok) throw new Error(gate.reason);
  await promoteTraffic({ lane, ratio: 0.1, observeHours: 4 });
  return { status: "promoted", lane, ratio: 0.1 };
}
// 4 小时观察无 P0/P1 告警后自动推进至 100%`;

export function UiShowcasePage() {
  const [dark, setDark] = useState<boolean>(() => {
    if (typeof document === "undefined") return true;
    const attr = document.documentElement.getAttribute("data-theme");
    if (attr === "light") return false;
    if (attr === "dark") return true;
    return window.matchMedia?.("(prefers-color-scheme: dark)").matches ?? true;
  });
  const [savedDeliverables, setSavedDeliverables] = useState<Record<string, boolean>>({
    pptx: true,
  });
  const [decisionOption, setDecisionOption] = useState<"tue14" | "tue22">("tue14");
  const [inlineChoicePicked, setInlineChoicePicked] = useState<string | null>(null);
  const [specCodeExpanded, setSpecCodeExpanded] = useState(false);
  const [envSecretVisible, setEnvSecretVisible] = useState(false);
  const [soundOn, setSoundOn] = useState<boolean>(() => isUiSoundEnabled());
  const [viewport, setViewport] = useState<ViewportPreset>("full");

  // Interactive primitive states
  const [segmentValue, setSegmentValue] = useState("overview");
  const [chips, setChips] = useState<string[]>(["tokens", "motion"]);
  const [checkedA, setCheckedA] = useState(true);
  const [checkedB, setCheckedB] = useState<boolean | "indeterminate">("indeterminate");
  const [switchA, setSwitchA] = useState(true);
  const [switchB, setSwitchB] = useState(false);
  const [searchText, setSearchText] = useState("");
  const [email, setEmail] = useState("");
  const [emailError, setEmailError] = useState<string | undefined>(undefined);
  const [emailShakeKey, setEmailShakeKey] = useState(0);
  const [tickProgress, setTickProgress] = useState(65);
  const { copy, isCopied } = useCopyFeedback();
  const commandCopied = isCopied("command");
  const [confirmClearCacheOpen, setConfirmClearCacheOpen] = useState(false);

  // AI status & reasoning states
  const [workingVariant, setWorkingVariant] = useState<AgentWorkingVariant>("drive");
  const [traceShown, setTraceShown] = useState(TRACE_STEPS.length);
  const [traceThinking, setTraceThinking] = useState(false);
  const [traceOpen, setTraceOpen] = useState(true);

  // Expressive Color & Bencho-Grade Motion lab states
  const [selectedHue, setSelectedHue] = useState<ExpressiveHue>("blue");
  const [notifications, setNotifications] = useState<readonly StackedNotificationItem[]>(
    INITIAL_NOTIFICATIONS,
  );
  const [notifSeq, setNotifSeq] = useState(5);

  const handleDismissNotification = (id: string) => {
    setNotifications((prev) => {
      const remaining = prev.filter((item) => item.id !== id);
      if (remaining.length >= 3) return remaining;
      const recycled = INITIAL_NOTIFICATIONS[notifSeq % INITIAL_NOTIFICATIONS.length]!;
      setNotifSeq((seq) => seq + 1);
      return [
        {
          ...recycled,
          id: `n-${notifSeq}`,
          timeLabel: "刚刚",
        },
        ...remaining,
      ];
    });
  };

  const handleNotificationAction = (id: string) => {
    setNotifications((prev) =>
      prev.map((item) =>
        item.id === id
          ? {
              ...item,
              tone: "success",
              title: "配额扩容已完成",
              description: "并发上限已平滑提升至 24 路沙箱实例",
              actionLabel: undefined,
              timeLabel: "刚刚",
            }
          : item,
      ),
    );
  };

  // ReasoningLevelPicker RP-01 ~ RP-13 lab
  const [reasoningModel, setReasoningModel] = useState<string>("compact-3");
  const [reasoningValue, setReasoningValue] = useState<string | null>("medium");
  const [reasoningPres, setReasoningPres] = useState<ReasoningLevelPresentation>("auto");
  const [reasoningStateMode, setReasoningStateMode] = useState<"ready" | "loading" | "saving" | "error">("ready");
  const [reasoningNarrow, setReasoningNarrow] = useState(false);
  const [reasoningFallbackNote, setReasoningFallbackNote] = useState<string>("");

  // Compact ReasoningDialPicker (R03 + I01 + M2 + C02 + S01) showcase lab
  const [dialModelKey, setDialModelKey] = useState<"astra" | "claude">("astra");
  const [dialEffort, setDialEffort] = useState<string>("persistent");

  useEffect(() => {
    finishBootLoader({ immediate: true });
  }, []);

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", dark ? "dark" : "light");
    document.documentElement.removeAttribute("data-brand-color");
  }, [dark]);

  const handleToggleSound = (enabled: boolean) => {
    setSoundOn(enabled);
    setUiSoundEnabled(enabled);
    if (enabled) {
      playUiSound("lever", { force: true });
    }
  };

  const handleReplayTrace = () => {
    setTraceThinking(true);
    setTraceOpen(true);
    setTraceShown(1);
    playUiSound("tick");
  };

  useEffect(() => {
    if (!traceThinking) return;
    if (traceShown >= TRACE_STEPS.length) {
      const settleId = window.setTimeout(() => {
        setTraceThinking(false);
        playUiSound("confirm");
      }, 650);
      return () => window.clearTimeout(settleId);
    }
    const nextId = window.setTimeout(() => {
      setTraceShown((count) => count + 1);
    }, 750);
    return () => window.clearTimeout(nextId);
  }, [traceThinking, traceShown]);

  const handleValidateEmail = () => {
    const valid = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.trim());
    if (!valid) {
      setEmailError(email.trim() ? "邮箱格式不正确，请检查后再提交" : "请输入邮箱地址");
      setEmailShakeKey((key) => key + 1);
      return;
    }
    setEmailError(undefined);
    playUiSound("confirm");
    toast.success("表单校验通过");
  };

  const handleSwitchReasoningModel = (nextModel: string) => {
    setReasoningModel(nextModel);
    const spec = DEMO_REASONING_MODELS[nextModel];
    if (!spec) return;
    const stillValid =
      reasoningValue !== null &&
      spec.options.some((opt) => opt.value === reasoningValue && !opt.disabled);
    if (!stillValid) {
      setReasoningValue(spec.defaultValue);
      setReasoningFallbackNote(
        spec.defaultValue
          ? `模型切换后原档位不可用，已自动回退到「${spec.options.find((o) => o.value === spec.defaultValue)?.label ?? spec.defaultValue}」`
          : "该模型不支持手动选择推理强度",
      );
    } else {
      setReasoningFallbackNote("");
    }
  };

  const activeModelSpec = DEMO_REASONING_MODELS[reasoningModel] ?? DEMO_REASONING_MODELS["compact-3"]!;
  const containerMaxWidth =
    viewport === "360" ? "360px" : viewport === "768" ? "768px" : "1136px";

  return (
    <DokodMotionProvider>
      <div className="min-h-full bg-[var(--background)] text-[var(--text-primary)]">
      <Toaster position="bottom-right" />
      <PageHeader
        variant="bar"
        title="dokod UI Design System Showcase"
        controls={
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="emphasis">DEV ONLY</Badge>
            <ThemeSwitch
              size="sm"
              checked={dark}
              onCheckedChange={setDark}
              ariaLabel="切换深浅主题"
            />
            <SegmentBar
              ariaLabel="预览视口宽度"
              size="compact"
              width="auto"
              value={viewport}
              segments={[
                { value: "360", label: "360px" },
                { value: "768", label: "768px" },
                { value: "full", label: "Full" },
              ]}
              onValueChange={(next) => setViewport(next as ViewportPreset)}
            />
          </div>
        }
        actions={
          <div className="flex items-center gap-2">
            <span className="inline-flex items-center gap-1.5 type-meta text-[var(--text-secondary)]">
              {soundOn ? <VolumeOnIcon size={14} /> : <VolumeOffIcon size={14} />}
              <span>交互音效</span>
            </span>
            <Switch
              aria-label="开启精密交互微音效"
              size="compact"
              checked={soundOn}
              onCheckedChange={handleToggleSound}
            />
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                window.location.assign("/");
              }}
            >
              返回工作台
            </Button>
          </div>
        }
      />

      <main
        className="mx-auto flex flex-col gap-6 px-6 py-6 transition-[max-width] duration-[var(--duration-surface)] ease-[var(--ease-out-quart)]"
        style={{ maxWidth: containerMaxWidth }}
      >
        {/* 1. Unified Surface Ladder (Apple Pure White Light & V4 Charcoal Dark) */}
        <Card>
          <CardHeader>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="type-eyebrow text-[var(--text-tertiary)]">FOUNDATION / 01</p>
                <CardTitle>单一双模表面阶梯与柔和低饱和蓝强调色</CardTitle>
              </div>
              <StatusBadge tone="running" label={dark ? "暗色石墨 #171717 / #212121" : "浅色 Apple 纯白 #FFFFFF"} />
            </div>
            <CardDescription>
              所有颜色集中声明于 theme.css，取消多套品牌主题色切换，仅保留唯一深浅双模规范：浅色采用 Apple 官网纯白主画布（#FFFFFF）与 #F5F5F7 侧栏/内嵌层、低饱和主蓝 #3B6CC8 胶囊按钮；暗色采用高明度哑光石墨阶梯（#171717 左侧栏 / #212121 主画布、顶栏与右侧栏 / #282828 悬浮卡片 / #3A3A3A 助理气泡）、柔和易读文字（#ECECF1）与克制蓝 #3A66BD 对话强调。
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
              {[
                { name: "L0 Rail", token: "--background-panel" },
                { name: "L1 Canvas", token: "--background" },
                { name: "L2 Card", token: "--card" },
                { name: "L2+ Hover", token: "--card-hover-bg" },
                { name: "L3 Field", token: "--surface-well" },
              ].map((step) => (
                <div
                  key={step.token}
                  className="flex flex-col gap-1.5 rounded-[var(--radius-input)] border border-[var(--card-edge)] p-2.5"
                  style={{ backgroundColor: `var(${step.token})` }}
                >
                  <span className="type-meta font-medium text-[var(--text-primary)]">
                    {step.name}
                  </span>
                  <code className="font-mono text-[11px] text-[var(--text-tertiary)]">
                    {step.token}
                  </code>
                </div>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-1">
              {[
                { label: "Badge 5px", token: "--radius-badge" },
                { label: "Control 7px", token: "--radius-control" },
                { label: "Input 8px", token: "--radius-input" },
                { label: "Track / Card 10px", token: "--radius-card" },
                { label: "Dialog Max 12px", token: "--radius-dialog" },
              ].map((r) => (
                <span
                  key={r.token}
                  className="inline-flex h-7 items-center border border-[var(--card-edge)] bg-[var(--surface-quiet)] px-2.5 font-mono text-[11px] text-[var(--text-secondary)]"
                  style={{ borderRadius: `var(${r.token})` }}
                >
                  {r.label}
                </span>
              ))}
            </div>
          </CardContent>
        </Card>

        {/* 1B. Chief Agent vs Task Agent Reply Spec */}
        <Card id="agent-reply-spec">
          <CardHeader>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="type-eyebrow text-[var(--text-tertiary)]">
                  AGENT REPLY SPEC / CHIEF VS TASK
                </p>
                <CardTitle>
                  主会话与任务回复规范（柔和低饱和蓝用户气泡 / 方案 D 气泡内引用 / 主控有气泡 / 任务无气泡）
                </CardTitle>
              </div>
              <StatusBadge tone="ok" label="统一双模规范" />
            </div>
            <CardDescription>
              切换深浅双模可实时验证：暗色采用哑光石墨阶梯（#212121 画布与右侧栏 / #3A3A3A 助理气泡与内联卡片 / #242424 嵌套产出卡 / #1C1C1C 代码块 / #3A66BD 克制蓝用户气泡 / #8AB0F2 行内代码），浅色会话采用纯中性灰阶（#FFFFFF 画布 / #F5F5F5 助理气泡与内联卡片 / #FFFFFF 嵌套产出卡与代码块 / #0D0D0D 主按钮与文字 / #3A66BD 克制蓝用户气泡 / #2C54A3 行内代码）。
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div
              style={{
                display: "grid",
                gridTemplateColumns:
                  viewport === "360"
                    ? "minmax(0, 1fr)"
                    : "repeat(auto-fit, minmax(420px, 1fr))",
                gap: 16,
              }}
            >
              {(
                [
                  {
                    key: "chief",
                    title: "主控 Agent（带回复气泡）",
                    subtitle: ".dokod-assistant-conversation",
                    isChief: true,
                  },
                  {
                    key: "task",
                    title: "任务 Agent（无气泡文档流）",
                    subtitle: '[data-timeline-style="minimal"]',
                    isChief: false,
                  },
                ] as const
              ).map((pane) => {
                const codeCopyKey = `code-${pane.key}`;
                const renderUserReply = () => (
                  <div className="chat-row chat-user" style={{ maxWidth: "92%", margin: "0 0 12px auto" }}>
                    <div className="thread-user-message chat-input-bubble">
                      <div className="dokod-historical-input">
                        <div className="dokod-historical-attachment">
                          <button
                            type="button"
                            className="dokod-historical-attachment__preview"
                            onClick={() => toast.info("预览 Q2-复盘数据底稿.pdf")}
                          >
                            <span className="dokod-historical-attachment__icon" aria-hidden="true">
                              <img
                                alt=""
                                draggable={false}
                                src={bootstrapArtifactIconUrls.pdf}
                                className="size-full object-contain"
                              />
                            </span>
                            <div>
                              <strong>Q2-复盘数据底稿.pdf</strong>
                              <small>1.8 MB</small>
                            </div>
                          </button>
                        </div>
                        <div className="dokod-input-text">
                          <section className="dokod-reply-quote type-small" role="group">
                            <button
                              type="button"
                              className="dokod-reply-quote__content"
                              onClick={() => toast.info("定位到原消息")}
                            >
                              <ReplyIcon size={12} aria-hidden />
                              <span className="shrink-0 font-medium">doko</span>
                              <span className="dokod-reply-quote__excerpt">
                                上季度增长漏斗和核心定价表已经整理完毕，随时可以启动 Q3 发布统筹。
                              </span>
                            </button>
                          </section>
                          <div>
                            按这份底稿把白皮书、高管汇报稿和交付状态一起整理出来。
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                );

                const renderAgentBody = () => (
                  <div className="chat-row" style={{ paddingInline: 0, paddingBlock: 0 }}>
                    <div className="chat-message-anchor" style={{ maxWidth: "100%" }}>
                      <div data-agent-quote-role="assistant">
                        <div className="chat-markdown" style={{ width: "100%" }}>
                          {pane.isChief ? (
                            <div
                              className="dokod-origin-header"
                              data-has-task="true"
                            >
                              <div className="dokod-task-footer__row" data-status="running" data-running="true">
                                <span className="dokod-task-footer__open">
                                  <span className="dokod-task-footer__icon-wrap">
                                    <span className="dokod-dispatch-kind" aria-hidden="true">
                                      <TaskIcon size={12} />
                                    </span>
                                  </span>
                                  <span className="dokod-task-footer__text">
                                    <span className="dokod-task-footer__prefix">已派发 </span>
                                    <span className="dokod-task-footer__title">官网交互落地页与截图验收</span>
                                  </span>
                                </span>
                                <span className="dokod-task-footer__trailing">
                                  <StatusBadge tone="running" size="sm" pulse label="进行中" />
                                </span>
                              </div>
                              <div className="dokod-task-footer__row" data-status="waiting">
                                <span className="dokod-task-footer__open">
                                  <span className="dokod-task-footer__icon-wrap">
                                    <span className="dokod-dispatch-kind" aria-hidden="true">
                                      <TaskIcon size={12} />
                                    </span>
                                  </span>
                                  <span className="dokod-task-footer__text">
                                    <span className="dokod-task-footer__prefix">待处理 </span>
                                    <span className="dokod-task-footer__title">灰度发布窗口确认</span>
                                  </span>
                                </span>
                                <span className="dokod-task-footer__trailing">
                                  <StatusBadge tone="warn" size="sm" label="待确认" />
                                </span>
                              </div>
                              <div className="dokod-task-footer__row" data-status="completed">
                                <span className="dokod-task-footer__open">
                                  <span className="dokod-task-footer__icon-wrap">
                                    <span className="dokod-dispatch-kind" aria-hidden="true">
                                      <TaskIcon size={12} />
                                    </span>
                                  </span>
                                  <span className="dokod-task-footer__text">
                                    <span className="dokod-task-footer__prefix">来自任务 </span>
                                    <span className="dokod-task-footer__title">Q3 白皮书与高管汇报稿导出</span>
                                  </span>
                                </span>
                                <span className="dokod-task-footer__trailing">
                                  <span className="dokod-task-footer__status" data-status="completed">
                                    <CheckIcon size={12} className="dokod-task-status__icon" aria-hidden />
                                    <span>已完成</span>
                                  </span>
                                </span>
                              </div>
                            </div>
                          ) : null}
                          <p style={{ marginTop: 0 }}>
                            已基于 <code data-code-kind="literal">ppe-q3-launch</code> 与{" "}
                            <MentionPill kind="file" label="Q2-复盘数据底稿.pdf" removable={false} tooltipEnabled={false} />{" "}
                            <MentionPill kind="app" label="每日巡检自动化" removable={false} tooltipEnabled={false} />{" "}
                            <MentionPill kind="thread" label="Q3 官网改版" removable={false} tooltipEnabled={false} />{" "}
                            完成交付整理：
                          </p>
                          <div className="chat-table-scroll">
                            <table>
                              <thead>
                                <tr>
                                  <th>交付模块</th>
                                  <th>格式</th>
                                  <th>当前状态</th>
                                </tr>
                              </thead>
                              <tbody>
                                <tr>
                                  <td>Q3 战略白皮书</td>
                                  <td>PDF</td>
                                  <td>
                                    <StatusBadge tone="ok" label="已交付" />
                                  </td>
                                </tr>
                                <tr>
                                  <td>官网交互落地页</td>
                                  <td>HTML</td>
                                  <td>
                                    <StatusBadge tone="running" label="渲染中" />
                                  </td>
                                </tr>
                                <tr>
                                  <td>灰度窗口拍板</td>
                                  <td>Decision</td>
                                  <td>
                                    <StatusBadge tone="warn" label="待决定" />
                                  </td>
                                </tr>
                                <tr>
                                  <td>生产发布校验</td>
                                  <td>Gate</td>
                                  <td>
                                    <StatusBadge tone="err" label="需重试" />
                                  </td>
                                </tr>
                              </tbody>
                            </table>
                          </div>

                          <figure className="chat-code" data-code-collapsed={!specCodeExpanded ? "true" : undefined}>
                            <figcaption>
                              <span>deploy-canary.ts</span>
                              <button type="button" onClick={event => void copy(sampleCode, {
                                key: codeCopyKey, anchor: event.currentTarget, copiedLabel: "已复制代码片段",
                              })}>
                                <CopyStateIcon copied={isCopied(codeCopyKey)} idleIcon={<CopyIcon size={13} />} />
                                复制
                              </button>
                            </figcaption>
                            <div className="chat-code-body">
                              <pre>
                                <code>{sampleCode}</code>
                              </pre>
                              <div
                                className={
                                  specCodeExpanded
                                    ? "chat-code-toggle-wrap chat-code-toggle-wrap--expanded"
                                    : "chat-code-toggle-wrap chat-code-toggle-wrap--collapsed"
                                }
                              >
                                <button
                                  type="button"
                                  className="chat-code-toggle"
                                  onClick={() => setSpecCodeExpanded((v) => !v)}
                                >
                                  {specCodeExpanded ? "收起代码" : "展开全部 7 行"}
                                </button>
                              </div>
                            </div>
                          </figure>

                          <div style={{ display: "flex", flexDirection: "column", gap: 8, marginTop: 10 }}>
                            {[
                              { id: "pdf", name: "2026_Q3_新品发布白皮书.pdf", meta: "2.4 MB，本次会话", icon: bootstrapArtifactIconUrls.pdf },
                              { id: "pptx", name: "Q3_发布会高管汇报稿.pptx", meta: "8.7 MB，本次会话", icon: bootstrapArtifactIconUrls.presentation },
                            ].map((doc) => {
                              const saved = Boolean(savedDeliverables[doc.id]);
                              return (
                                <div key={doc.id} className="dokod-deliverable-card dokod-deliverable-card--artifact">
                                  <button
                                    type="button"
                                    className="dokod-deliverable-card__main"
                                    onClick={() => toast.info(`预览 ${doc.name}`)}
                                  >
                                    <span className="dokod-deliverable-card__icon" aria-hidden="true">
                                      <img alt="" draggable={false} src={doc.icon} className="size-[22px] object-contain" />
                                    </span>
                                    <span className="dokod-deliverable-card__body">
                                      <span className="dokod-deliverable-card__title">{doc.name}</span>
                                      <span className="dokod-deliverable-card__meta">{doc.meta}</span>
                                    </span>
                                  </button>
                                  <div className="dokod-deliverable-card__controls">
                                    <button
                                      type="button"
                                      className="dokod-deliverable-card__icon-action"
                                      aria-label={`引用 ${doc.name}`}
                                      onClick={() => toast.info(`已引用 ${doc.name}`)}
                                    >
                                      <AtLinedIcon size={14} aria-hidden />
                                    </button>
                                    <button
                                      type="button"
                                      className="dokod-deliverable-card__icon-action"
                                      aria-label={`下载 ${doc.name}`}
                                      onClick={() => toast.info(`开始下载 ${doc.name}`)}
                                    >
                                      <DownloadIcon size={14} aria-hidden />
                                    </button>
                                    <button
                                      type="button"
                                      className="dokod-deliverable-card__action"
                                      data-saved={saved ? "true" : undefined}
                                      onClick={() =>
                                        setSavedDeliverables((prev) => ({ ...prev, [doc.id]: !prev[doc.id] }))
                                      }
                                    >
                                      {saved ? (
                                        <>
                                          <CheckIcon size={13} aria-hidden />
                                          <span>已存云盘</span>
                                        </>
                                      ) : (
                                        <span>存云盘</span>
                                      )}
                                    </button>
                                  </div>
                                </div>
                              );
                            })}
                          </div>

                          <div className="chat-inline-choices-wrap">
                            <div className="chat-inline-choices">
                              {[
                                { id: "confirm-canary", label: "先走 10% 灰度验证" },
                                { id: "export-pdf", label: "同步导出英文版 PDF" },
                              ].map((choice, index) => (
                                <ChatInlineChoiceButton
                                  key={choice.id}
                                  index={index}
                                  label={choice.label}
                                  picked={inlineChoicePicked === choice.id}
                                  editAriaLabel={`${choice.label} — 编辑后发送`}
                                  editTitle="编辑后发送"
                                  sendAriaLabel={`直接发送：${choice.label}`}
                                  onEditClick={() => {
                                    toast.info(`已填入输入框：${choice.label}`);
                                  }}
                                  onClick={() => {
                                    setInlineChoicePicked(choice.id);
                                    toast.info(`已直接发送：${choice.label}`);
                                    window.setTimeout(() => setInlineChoicePicked(null), 900);
                                  }}
                                />
                              ))}
                            </div>
                          </div>
                        </div>
                      </div>
                    </div>

                    <InteractiveCard
                      status="pending"
                      label="发布窗口确认"
                      statusLabel="待你拍板"
                      summary="灰度发布窗口定在哪个时段？"
                      cardId="showcase-card-1"
                      quote="灰度发布窗口定在哪个时段？"
                      onReply={() => toast.info("已引用到输入框")}
                      footer={
                        <Button type="button" size="xs" variant="ghost">忽略</Button>
                      }
                    >
                      <div className="dokod-question-card__title">灰度发布窗口定在哪个时段？</div>
                      <div className="dokod-question-card__options">
                        {[
                          { id: "tue14" as const, label: "周二 14:00 灰度 10%，观察 4 小时后全量", description: "避开早高峰，值班与研发全员在线", recommended: true },
                          { id: "tue22" as const, label: "周二 22:00 夜间低峰直接全量", description: "流量影响最小，需安排值守" },
                        ].map((opt) => (
                          <button
                            key={opt.id}
                            type="button"
                            className="dokod-question-card__option"
                            data-recommended={opt.recommended || undefined}
                            onClick={() => setDecisionOption(opt.id)}
                          >
                            <span
                              className="dokod-inline-card__indicator"
                              data-checked={decisionOption === opt.id ? "true" : undefined}
                              aria-hidden="true"
                            >
                              {decisionOption === opt.id ? <CheckIcon size={10} /> : null}
                            </span>
                            <QuestionOptionCopy option={opt} />
                          </button>
                        ))}
                      </div>
                    </InteractiveCard>

                    <InteractiveCard
                      status="pending"
                      label="环境变量请求"
                      statusLabel="待处理"
                      summary="配置发布密钥环境变量"
                      cardId="showcase-card-2"
                      quote="配置发布密钥环境变量"
                      onReply={() => toast.info("已引用到输入框")}
                      footer={
                        <>
                          <Button type="button" size="sm" variant="secondary">仅保存</Button>
                          <Button type="button" size="sm">保存并继续</Button>
                        </>
                      }
                    >
                      <div className="dokod-inline-card__identity">
                        <span className="dokod-inline-card__icon" aria-hidden="true">
                          <LockFilledIcon size={15} />
                        </span>
                        <div className="dokod-inline-card__heading">
                          <strong className="dokod-inline-card__title">配置发布密钥环境变量</strong>
                        </div>
                      </div>
                      <div className="dokod-inline-card__form">
                        <div className="dokod-inline-card__field">
                          <span className="dokod-inline-card__field-name">DOKOD_RELEASE_TOKEN</span>
                          <div className="dokod-inline-card__input-row">
                            <Input
                              aria-label="DOKOD_RELEASE_TOKEN"
                              type={envSecretVisible ? "text" : "password"}
                              defaultValue="dk_live_q3_launch_9842"
                              readOnly
                            />
                            <button
                              type="button"
                              className="dokod-inline-card__icon-btn"
                              aria-label={envSecretVisible ? "隐藏" : "显示"}
                              onClick={() => setEnvSecretVisible((v) => !v)}
                            >
                              <EyeIcon size={14} aria-hidden />
                            </button>
                          </div>
                        </div>
                      </div>
                    </InteractiveCard>

                    <InteractiveCard
                      status="completed"
                      label="环境变量请求"
                      statusLabel="已保存"
                      summary={<strong>环境变量</strong>}
                      cardId="showcase-card-3"
                      quote="环境变量：已保存"
                      onReply={() => toast.info("已引用到输入框")}
                    >
                      <div className="dokod-inline-card__field-line">
                        <span className="dokod-inline-card__field-name">DOKOD_RELEASE_TOKEN</span>
                        <p className="dokod-inline-card__field-desc">发布流水线推送制品时使用</p>
                      </div>
                    </InteractiveCard>

                    <div className="chat-queue-timeline" style={{ paddingBlock: "10px 4px" }}>
                      <div className="chat-queue-item">
                        <div className="chat-queue-bubble">
                          <div className="chat-queue-markdown">
                            <p>灰度放量完成后顺便生成一份复盘摘要发到飞书群。</p>
                          </div>
                        </div>
                        <div className="chat-queue-actions">
                          <button type="button" className="chat-queue-send-button" onClick={() => toast.info("立即插队发送")}>
                            立即插队
                          </button>
                        </div>
                      </div>
                    </div>

                    <div className="chat-run-error" data-tone="danger" style={{ marginInlineStart: 0 }}>
                      <WorkbenchError scene="chat" message="上游构建节点连接超时，未写入任何变更。请重试当前回合。" />
                    </div>
                  </div>
                );

                return (
                  <div key={pane.key} style={{ minWidth: 0 }}>
                    <div
                      className={
                        pane.isChief
                          ? "chat-pane dokod-assistant-conversation"
                          : "chat-pane"
                      }
                      style={{
                        borderRadius: 14,
                        backgroundColor: "var(--chat-canvas-bg)",
                        padding: 16,
                        display: "flex",
                        flexDirection: "column",
                        gap: 12,
                        height: "100%",
                      }}
                    >
                      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                        <strong style={{ fontSize: 13, fontWeight: 600, color: "var(--text-primary)" }}>
                          {pane.title}
                        </strong>
                        <span className="font-mono" style={{ fontSize: 11, color: "var(--text-tertiary)" }}>
                          {pane.subtitle}
                        </span>
                      </div>
                      <div data-timeline-style={pane.isChief ? undefined : "minimal"}>
                        {renderUserReply()}
                        {renderAgentBody()}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* 1B-2. Async reply bubble: warm-stone vertical-bar top quote + hover-peekable bottom task footer */}
            <div
              id="origin-header-spec"
              className="chat-pane dokod-assistant-conversation"
              style={{
                marginTop: 16,
                borderRadius: 14,
                backgroundColor: "var(--chat-canvas-bg)",
                padding: 16,
                display: "grid",
                gridTemplateColumns:
                  viewport === "360"
                    ? "minmax(0, 1fr)"
                    : "repeat(auto-fit, minmax(420px, 1fr))",
                gap: 16,
              }}
            >
              {/* Async task reply: top warm-stone origin quote + bottom hover-peekable task row */}
              <div style={{ display: "flex", flexDirection: "column", gap: 8, minWidth: 0 }}>
                <span className="font-mono" style={{ fontSize: 11, color: "var(--text-tertiary)" }}>
                  ASYNC REPLY / 顶部竖线暖石引用 + 底部可悬停任务行
                </span>
                <div className="chat-row" style={{ padding: 0 }}>
                  <div className="chat-message-anchor" style={{ maxWidth: "100%", width: "100%" }}>
                    <div data-agent-quote-role="assistant">
                      <div className="chat-markdown" style={{ width: "100%" }}>
                        <div
                          className="dokod-origin-header"
                          data-has-origin="true"
                          data-interactive="true"
                          data-showcase-variant="origin-and-footer-task"
                        >
                          <div className="dokod-origin-header__row">
                            <button
                              type="button"
                              className="dokod-origin-header__button"
                              onClick={() => toast.info("已定位原提问")}
                            >
                              <span className="dokod-origin-header__bar" aria-hidden="true" />
                              <span className="dokod-origin-header__excerpt">
                                帮我修复输入框换行时模型选择器对齐的问题，顺便检查浅色和深色主题
                              </span>
                            </button>
                          </div>
                        </div>
                        <div className="chat-markdown-body">
                          <div className="chat-markdown-block">
                            <p>
                              输入框换行时模型选择器对齐的问题已经修好了，主要调整了多行态下的弹性对齐与基线计算，已同步在浅色与暗色主题下验证。
                            </p>
                          </div>
                        </div>
                        <div className="dokod-task-footer" data-status="completed">
                          <div
                            className="dokod-task-footer__row"
                            data-status="completed"
                          >
                            <div className="dokod-task-footer__main">
                              <button
                                type="button"
                                className="dokod-task-footer__open"
                                onClick={() => toast.info("打开关联任务详情")}
                              >
                                <span className="dokod-task-footer__icon-wrap">
                                  <span className="dokod-dispatch-kind" aria-hidden="true">
                                    <TaskIcon size={12} />
                                  </span>
                                </span>
                                <span className="dokod-task-footer__title">
                                  修复输入框换行时模型选择器对齐
                                </span>
                              </button>
                              <span className="dokod-task-footer__trailing">
                                <StatusBadge
                                  tone="ok"
                                  size="sm"
                                  label="已完成"
                                  className="dokod-task-footer__status"
                                  data-status="completed"
                                />
                                <ArrowRightIcon
                                  size={13}
                                  aria-hidden="true"
                                  className="dokod-task-footer__chevron"
                                />
                              </span>
                            </div>
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              {/* Variants: scheduled push fallback + adjacent reply (bottom task footer only) */}
              <div style={{ display: "flex", flexDirection: "column", gap: 12, minWidth: 0 }}>
                <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                  <span className="font-mono" style={{ fontSize: 11, color: "var(--text-tertiary)" }}>
                    SCHEDULED PUSH / 定时主动推送兜底（无点击跳转）
                  </span>
                  <div className="chat-row" style={{ padding: 0 }}>
                    <div className="chat-message-anchor" style={{ maxWidth: "100%", width: "100%" }}>
                      <div data-agent-quote-role="assistant">
                        <div className="chat-markdown" style={{ width: "100%" }}>
                          <div
                            className="dokod-origin-header"
                            data-origin-kind="automation"
                            data-showcase-variant="scheduled-push"
                          >
                            <div className="dokod-origin-header__row">
                              <div className="dokod-origin-header__static dokod-origin-header__static--automation">
                                <RecentLinedIcon
                                  size={13}
                                  className="dokod-origin-header__clock-icon"
                                  aria-hidden="true"
                                />
                                <span className="dokod-origin-header__excerpt">每日 PR 巡检早报</span>
                              </div>
                            </div>
                          </div>
                          <div className="chat-markdown-body">
                            <div className="chat-markdown-block">
                              <p>今日共汇总 3 个待合并 PR，其中 1 个需要重新触发 CI 回归检查。</p>
                            </div>
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>

                <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                  <span className="font-mono" style={{ fontSize: 11, color: "var(--text-tertiary)" }}>
                    ADJACENT REPLY / 紧邻回复（隐藏顶部引用，仅底部任务行）
                  </span>
                  <div className="chat-row" style={{ padding: 0 }}>
                    <div className="chat-message-anchor" style={{ maxWidth: "100%", width: "100%" }}>
                      <div data-agent-quote-role="assistant">
                        <div className="chat-markdown" style={{ width: "100%" }}>
                          <div className="chat-markdown-body">
                            <div className="chat-markdown-block">
                              <p>回归检查正在执行中，当前已完成前两项验证，稍后会继续回报结果。</p>
                            </div>
                          </div>
                          <div className="dokod-task-footer" data-status="running">
                            <div
                              className="dokod-task-footer__row"
                              data-status="running"
                              data-running="true"
                            >
                              <div className="dokod-task-footer__main">
                                <button
                                  type="button"
                                  className="dokod-task-footer__open"
                                  onClick={() => toast.info("打开运行中任务")}
                                >
                                  <span className="dokod-task-footer__icon-wrap">
                                    <span className="dokod-dispatch-kind" aria-hidden="true">
                                      <TaskIcon size={12} />
                                    </span>
                                  </span>
                                  <span className="dokod-task-footer__title">
                                    前端类型检查与双主题截图回归
                                  </span>
                                </button>
                                <span className="dokod-task-footer__trailing">
                                  <RunningBars
                                    role="status"
                                    aria-label="运行中"
                                    data-status="running"
                                    className="dokod-task-footer__status dokod-thread-status-eq"
                                  />
                                  <ArrowRightIcon
                                    size={13}
                                    aria-hidden="true"
                                    className="dokod-task-footer__chevron"
                                  />
                                </span>
                              </div>
                            </div>
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </CardContent>
        </Card>

        {/* 1C. External IM / Assistant Origin Badge Calibration */}
        <Card id="im-origin-badge-spec">
          <CardHeader>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="type-eyebrow text-[var(--text-tertiary)]">
                  MESSAGE ORIGIN BADGE / 01C
                </p>
                <CardTitle>
                  外部渠道来源微徽章（单行/多行气泡、悬停操作栏、连续消息、多渠道、附件与插话共存）
                </CardTitle>
              </div>
              <StatusBadge tone="running" label={dark ? "深色画布 #212121" : "浅色画布 #FFFFFF"} />
            </div>
            <CardDescription>
              复用真实工作台聊天样式（.chat-viewport / .chat-user / .thread-user-message / .dokod-user-message-markers），覆盖飞书、Slack、Telegram、主助理来源及边界场景。
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div
              style={{
                display: "grid",
                gridTemplateColumns:
                  viewport === "360"
                    ? "minmax(0, 1fr)"
                    : "repeat(auto-fit, minmax(420px, 1fr))",
                gap: 16,
              }}
            >
              {/* Panel A: Single-line Feishu + Hover Footer + Assistant reply */}
              <div style={{ minWidth: 0 }}>
              <div
                className="chat-pane dokod-assistant-conversation rounded-[var(--radius-card)] border border-[var(--card-edge)]"
                style={{ backgroundColor: "var(--chat-canvas-bg)", display: "flex", flexDirection: "column", height: "100%" }}
              >
                <div className="chat-viewport" style={{ overflowY: "visible", padding: "18px 20px", flex: "none" }}>
                  <div className="chat-column" style={{ paddingTop: 0 }}>
                    <div className="mb-3 flex items-center justify-between">
                      <span className="type-meta font-medium text-[var(--text-secondary)]">默认态与左侧操作栏悬停</span>
                      <span className="type-meta text-[var(--text-tertiary)]">单行飞书 / 多行长文</span>
                    </div>

                    <div className="chat-row chat-user" data-showcase-row="feishu-single">
                      <div className="chat-message-anchor">
                        <div className="thread-user-message chat-input-bubble">
                          <span className="dokod-user-message-markers" data-agent-annotation-exclude="true">
                            <QuickTooltip label="来自 飞书" side="top">
                              <span
                                className="dokod-user-message-marker"
                                role="img"
                                aria-label="来自 飞书"
                                data-showcase-badge="feishu-hover"
                              >
                                <LarkBrandIcon size={12} aria-hidden />
                              </span>
                            </QuickTooltip>
                          </span>
                          <div className="contents">{sampleMessage}</div>
                        </div>
                        <footer className="chat-message-footer">
                          <span className="chat-message-actions">
                            <button type="button" aria-label="复制" onClick={event => void copy(sampleMessage, {
                              key: "message", ...messageCopyFeedback(event.currentTarget), copiedLabel: "已复制消息",
                            })}>
                              <CopyStateIcon copied={isCopied("message")} idleIcon={<CopyIcon size={14} aria-hidden />} />
                            </button>
                            <button type="button" aria-label="引用" onClick={() => toast.info("引用消息")}>
                              <ReplyIcon size={14} aria-hidden />
                            </button>
                          </span>
                          <time className="chat-message-time">14:26</time>
                        </footer>
                      </div>
                    </div>

                    <div className="chat-row" data-assistant-markdown="true">
                      <div className="chat-message-anchor">
                        <div data-agent-quote-role="assistant">
                          <div className="chat-markdown">
                            <p style={{ margin: 0 }}>
                              最近 3 次提交主要包含消息气泡样式收紧、连接器状态同步和若干边界修复。
                            </p>
                          </div>
                        </div>
                      </div>
                    </div>

                    <div className="chat-row chat-user" data-showcase-row="feishu-multiline">
                      <div className="chat-message-anchor">
                        <div className="thread-user-message chat-input-bubble">
                          <span className="dokod-user-message-markers" data-agent-annotation-exclude="true">
                            <QuickTooltip label="来自 飞书" side="top">
                              <span className="dokod-user-message-marker" role="img" aria-label="来自 飞书">
                                <LarkBrandIcon size={12} aria-hidden />
                              </span>
                            </QuickTooltip>
                          </span>
                          <div className="contents">
                            请整理本周的变更清单，按后端接口、前端交互和配置调整三类汇总，并标注需要手动验证的项。
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
              </div>

              {/* Panel B: Multi-channel, Consecutive messages, Attachment & Steer coexistence */}
              <div style={{ minWidth: 0 }}>
              <div
                className="chat-pane dokod-assistant-conversation rounded-[var(--radius-card)] border border-[var(--card-edge)]"
                style={{ backgroundColor: "var(--chat-canvas-bg)", display: "flex", flexDirection: "column", height: "100%" }}
              >
                <div className="chat-viewport" style={{ overflowY: "visible", padding: "18px 20px", flex: "none" }}>
                  <div className="chat-column" style={{ paddingTop: 0 }}>
                    <div className="mb-3 flex items-center justify-between">
                      <span className="type-meta font-medium text-[var(--text-secondary)]">多渠道与边界场景</span>
                      <span className="type-meta text-[var(--text-tertiary)]">连续气泡 / 双渠道 / 附件 / 插话</span>
                    </div>

                    <div className="chat-row chat-user" data-user-continues-next="true">
                      <div className="chat-message-anchor">
                        <div className="thread-user-message chat-input-bubble">
                          <span className="dokod-user-message-markers" data-agent-annotation-exclude="true">
                            <QuickTooltip label="来自 Slack" side="top">
                              <span className="dokod-user-message-marker" role="img" aria-label="来自 Slack">
                                <SlackBrandIcon size={12} aria-hidden />
                              </span>
                            </QuickTooltip>
                          </span>
                          <div className="contents">帮我看下昨晚 CI 为什么红了</div>
                        </div>
                      </div>
                    </div>

                    <div
                      className="chat-row chat-user"
                      data-user-continues-prev="true"
                      data-user-continues-next="true"
                    >
                      <div className="chat-message-anchor">
                        <div className="thread-user-message chat-input-bubble">
                          <span className="dokod-user-message-markers" data-agent-annotation-exclude="true">
                            <QuickTooltip label="来自 Telegram" side="top">
                              <span className="dokod-user-message-marker" role="img" aria-label="来自 Telegram">
                                <TelegramBrandIcon size={12} aria-hidden />
                              </span>
                            </QuickTooltip>
                          </span>
                          <div className="contents">上线前再核对一下环境变量</div>
                        </div>
                      </div>
                    </div>

                    <div
                      className="chat-row chat-user"
                      data-user-continues-prev="true"
                      data-user-continues-next="true"
                    >
                      <div className="chat-message-anchor">
                        <div className="thread-user-message chat-input-bubble">
                          <span className="dokod-user-message-markers" data-agent-annotation-exclude="true">
                            <QuickTooltip label="来自 飞书" side="top">
                              <span className="dokod-user-message-marker" role="img" aria-label="来自 飞书">
                                <LarkBrandIcon size={12} aria-hidden />
                              </span>
                            </QuickTooltip>
                            <QuickTooltip label="来自 Slack" side="top">
                              <span className="dokod-user-message-marker" role="img" aria-label="来自 Slack">
                                <SlackBrandIcon size={12} aria-hidden />
                              </span>
                            </QuickTooltip>
                          </span>
                          <div className="contents">优先修复登录回调超时问题</div>
                        </div>
                      </div>
                    </div>

                    <div className="chat-row chat-user" data-user-continues-prev="true">
                      <div className="chat-message-anchor">
                        <div className="thread-user-message chat-input-bubble">
                          <span className="dokod-user-message-markers" data-agent-annotation-exclude="true">
                            <QuickTooltip label="来自 doko" side="top">
                              <span className="dokod-user-message-marker" role="img" aria-label="来自 doko">
                                <HandBotLinedIcon size={12} aria-hidden />
                              </span>
                            </QuickTooltip>
                          </span>
                          <div className="dokod-historical-input">
                            <div className="dokod-historical-attachment">
                              <button
                                type="button"
                                className="dokod-historical-attachment__preview"
                                onClick={() => toast.info("预览 release-notes.pdf")}
                              >
                                <span className="dokod-historical-attachment__icon" aria-hidden="true">
                                  <img
                                    alt=""
                                    draggable={false}
                                    src={bootstrapArtifactIconUrls.pdf}
                                    className="size-full object-contain"
                                  />
                                </span>
                                <div>
                                  <strong>release-notes.pdf</strong>
                                  <small>640 KB</small>
                                </div>
                              </button>
                            </div>
                            <div className="dokod-input-text">按附件同步发布说明</div>
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
              </div>
            </div>
          </CardContent>
        </Card>

        {/* 2. Authentic Bencho Color Grammar: Pure Monochrome Slabs + Vivid Chromatic Accents */}
        <Card>
          <CardHeader>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="type-eyebrow text-[var(--text-tertiary)]">
                  BENCHO COLOR GRAMMAR / 02
                </p>
                <CardTitle>正宗 Bencho 色彩语法：极致黑白墨阶容器 + 高纯度亮彩数据点缀</CardTitle>
              </div>
              <Badge variant="outline">95% MONOCHROME / 5% CHROMA</Badge>
            </div>
            <CardDescription>
              Bencho 的视觉高级感来自强烈反差而非花哨彩底与描边：卡片、芯片、轨道、辅助按钮一律严守纯净黑白灰墨阶（--card 与 --ink-wash-4/6/10/16）且无多余容器描边；高纯度冷暖跃迁色盘只落于数据条、8px 色点与裸色图标；流光 / AI 内发光严格锁定唯一蓝紫光晕配方（禁止旋转描边流光与彩虹多色流光）。
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-5">
            {/* Part A: Monochrome Ink & Slab Wash Ladder */}
            <div className="flex flex-col gap-2">
              <span className="type-eyebrow text-[var(--text-tertiary)]">
                A. MONOCHROME INK &amp; SLAB WASHES（无多余容器描边，严禁彩底彩框）
              </span>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-6">
                {[
                  { label: "Slab 底面", token: "--card", fg: "--text-primary" },
                  { label: "Wash 4%", token: "--ink-wash-4", fg: "--text-primary" },
                  { label: "Chip 6%", token: "--ink-wash-6", fg: "--text-primary" },
                  { label: "Action 10%", token: "--ink-wash-10", fg: "--text-primary" },
                  { label: "Hover 16%", token: "--ink-wash-16", fg: "--text-primary" },
                  { label: "Solid Ink", token: "--ink-solid", fg: "--ink-on-solid" },
                ].map((step) => (
                  <div
                    key={step.token}
                    style={{
                      backgroundColor: `var(${step.token})`,
                      color: `var(${step.fg})`,
                    }}
                    className="flex flex-col justify-between gap-2 rounded-[14px] p-3"
                  >
                    <span className="text-[12px] font-medium">{step.label}</span>
                    <code className="font-mono text-[10.5px] opacity-75">
                      {step.token}
                    </code>
                  </div>
                ))}
              </div>
            </div>

            {/* Part B: Bencho Chromatic 7-Color Spectrum */}
            <div className="flex flex-col gap-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="type-eyebrow text-[var(--text-tertiary)]">
                  B. BENCHO CHROMATIC ACCENTS（冷→暖高纯度数据与图标点缀色）
                </span>
                <span className="inline-flex h-6 items-center gap-1.5 rounded-full bg-[var(--ink-wash-6)] px-2.5 text-[11.5px] text-[var(--text-primary)]">
                  <span
                    aria-hidden="true"
                    style={{ backgroundColor: getExpressiveHueTokens(selectedHue).solid }}
                    className="size-2 rounded-[2px]"
                  />
                  <span>
                    当前点缀色：{EXPRESSIVE_HUE_META[selectedHue].zh} ({selectedHue})
                  </span>
                </span>
              </div>

              <div className="grid grid-cols-2 gap-2 rounded-[18px] bg-[var(--ink-wash-4)] p-2.5 sm:grid-cols-4 lg:grid-cols-7">
                {EXPRESSIVE_HUES.map((hue) => {
                  const tokens = getExpressiveHueTokens(hue);
                  const meta = EXPRESSIVE_HUE_META[hue];
                  const isSelected = selectedHue === hue;
                  return (
                    <button
                      key={hue}
                      type="button"
                      onClick={() => {
                        setSelectedHue(hue);
                        playUiSound("tick");
                      }}
                      className={`group flex cursor-pointer flex-col gap-2.5 rounded-[14px] bg-[var(--card)] p-2.5 text-left transition-transform duration-[var(--duration-press)] ease-[var(--ease-detent)] hover:-translate-y-0.5 active:scale-[0.98] focus-visible:outline-none focus-visible:[box-shadow:var(--focus-halo)] ${
                        isSelected ? "ring-2 ring-[var(--text-primary)]" : ""
                      }`}
                    >
                      <span
                        style={{ backgroundColor: tokens.solid }}
                        className="block h-10 w-full rounded-[8px]"
                        aria-hidden="true"
                      />
                      <div className="flex flex-col gap-0.5">
                        <span className="text-[12.5px] font-medium text-[var(--text-primary)]">
                          {meta.zh}
                        </span>
                        <span className="font-mono text-[10.5px] text-[var(--text-tertiary)]">
                          {meta.hexLight}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>

              {/* Clean monochrome chip strip showing how Bencho actually pairs color with neutral chips */}
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-[16px] bg-[var(--ink-wash-4)] px-3.5 py-2.5">
                <div className="flex flex-wrap items-center gap-1.5">
                  {EXPRESSIVE_HUES.slice(0, 5).map((hue) => (
                    <span
                      key={hue}
                      className="inline-flex h-7 items-center gap-2 rounded-full bg-[var(--ink-wash-6)] px-3 text-[12px] text-[var(--text-primary)]"
                    >
                      <span
                        aria-hidden="true"
                        style={{ backgroundColor: getExpressiveHueTokens(hue).solid }}
                        className="size-2 rounded-[2px]"
                      />
                      <span>{EXPRESSIVE_HUE_META[hue].zh}</span>
                    </span>
                  ))}
                </div>
                <span className="text-[11.5px] text-[var(--text-tertiary)]">
                  标准 Bencho 芯片范式：极淡灰无边框胶囊 + 8px 高纯色点
                </span>
              </div>
            </div>
          </CardContent>
        </Card>

        {/* 3. Bencho-Grade Expressive Motion & Chromatic Components */}
        <Card>
          <CardHeader>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="type-eyebrow text-[var(--text-tertiary)]">
                  EXPRESSIVE MOTION LAYER / 03
                </p>
                <CardTitle>Bencho 级高质感与动效组件库（无容器描边）</CardTitle>
              </div>
              <Badge variant="outline">@dokod/ui-system/expressive/*</Badge>
            </div>
            <CardDescription>
              所有 Expressive 卡片去掉多余容器描边，以纯净明度层次分离空间，支持浅/深双主题与系统「减弱动态效果」降级。
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-6">
            <div className="flex flex-col justify-between gap-3 rounded-[24px] bg-[var(--ink-wash-4)] p-4">
              <div>
                <p className="type-eyebrow text-[var(--text-tertiary)]">
                  03.1 STACKED NOTIFICATIONS (MIT)
                </p>
                <p className="mt-1 type-meta text-[var(--text-secondary)]">
                  改编自 Bencho MIT ToastStack：无描边纯净卡片 + 裸色语义图标 + 浅灰胶囊操作。
                </p>
              </div>
              <div className="flex items-center justify-center py-1">
                <StackedNotifications
                  items={notifications}
                  regionAriaLabel="系统通知堆叠演示"
                  dismissAriaLabelPrefix="关闭通知"
                  onDismiss={handleDismissNotification}
                  onAction={handleNotificationAction}
                />
              </div>
            </div>
          </CardContent>
        </Card>

        {/* 4. Web Audio Precision Sound Board */}
        <Card>
          <CardHeader>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="type-eyebrow text-[var(--text-tertiary)]">SOUND LAYER / 04</p>
                <CardTitle>Bencho 风格 Web Audio 精密仪器微音效（默认关闭）</CardTitle>
              </div>
              <Badge variant={soundOn ? "emphasis" : "outline"}>
                {soundOn ? "已开启" : "默认关闭"}
              </Badge>
            </div>
            <CardDescription>
              零外部音频文件、零第三方依赖，由浏览器原生 Web Audio API 实时合成。下方按钮支持直接试听全部 8 组机械音色。
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-wrap items-center gap-2">
            {UI_SOUND_EFFECTS.map((effect: UiSoundEffect) => (
              <Button
                key={effect}
                variant="outline"
                size="sm"
                sound={false}
                onClick={() => playUiSound(effect, { force: true })}
              >
                <VolumeOnIcon size={13} />
                <span className="font-mono">{effect}</span>
              </Button>
            ))}
          </CardContent>
        </Card>

        {/* 3. Buttons, Actions & Feedback */}
        <Card>
          <CardHeader>
            <p className="type-eyebrow text-[var(--text-tertiary)]">ACTIONS / 05</p>
            <CardTitle>按钮、复制回执、行内确认与弹层</CardTitle>
            <CardDescription>
              浅色主/次按钮采用 Apple 胶囊圆角（999px）与柔和蓝主色，暗色采用 V4 克制 8px 单色主按钮，图标按钮统一 7px 圆角与纯平 1px 细边悬停。
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="default">Primary CTA</Button>
              <Button variant="outline">Outline</Button>
              <Button variant="brand-soft">Soft brand</Button>
              <Button variant="secondary">Secondary</Button>
              <Button variant="ghost">Ghost</Button>
              <Button variant="destructive-secondary">Destructive Secondary</Button>
              <Button variant="destructive">Destructive</Button>
              <Button variant="default" disabled>
                Disabled
              </Button>
            </div>

            <Separator />

            <div className="flex flex-wrap items-center gap-3">
              <Button
                variant="outline"
                size="sm"
                className="dokod-copy-sheen"
                data-copied={commandCopied ? "true" : "false"}
                onClick={event => void copy("corepack pnpm install --frozen-lockfile --ignore-scripts", {
                  key: "command", anchor: event.currentTarget,
                })}
              >
                <CopyStateIcon copied={commandCopied} idleIcon={<CopyIcon size={14} />} />
                <span>{commandCopied ? "已复制命令" : "复制安装命令"}</span>
              </Button>

              <ConfirmPopover
                open={confirmClearCacheOpen}
                onOpenChange={setConfirmClearCacheOpen}
                tone="destructive"
                title="清理本地预览缓存？"
                description="清理后下次预览会重新加载资源。"
                confirmLabel="确认清理"
                cancelLabel="取消"
                onConfirm={() => {
                  setConfirmClearCacheOpen(false);
                  toast.success("本地预览缓存已清理");
                }}
                trigger={
                  <Button type="button" variant="outline" size="sm">
                    清理本地缓存
                  </Button>
                }
              />

              <Button
                variant="secondary"
                size="sm"
                onClick={() => toast.info("已触发 Sonner 轻量提示")}
              >
                触发 Toast
              </Button>

              <Dialog>
                <DialogTrigger asChild>
                  <Button variant="outline" size="sm">
                    打开 Dialog 示例
                  </Button>
                </DialogTrigger>
                <DialogContent closeLabel="关闭弹窗">
                  <DialogHeader>
                    <DialogTitle>现代国际主义弹窗契约（12px 圆角上限）</DialogTitle>
                    <DialogDescription>
                      支持焦点陷阱、中文 IME Escape 防误触，以及纯正双主题多品牌色一致渲染。
                    </DialogDescription>
                  </DialogHeader>
                  <DialogFooter>
                    <Button variant="default" size="sm">
                      确认操作
                    </Button>
                  </DialogFooter>
                </DialogContent>
              </Dialog>
            </div>
          </CardContent>
        </Card>

        {/* 4. Tactile Selection Controls, Chips, Form Error & Tick Progress */}
        <Card>
          <CardHeader>
            <p className="type-eyebrow text-[var(--text-tertiary)]">CONTROLS / 06</p>
            <CardTitle>弹簧分段器、零抖动筛选标签、复选开关、表单校验与刻度进度</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-5">
            <div className="flex flex-wrap items-center gap-4">
              <SegmentBar
                ariaLabel="内凹轨道分段器（带图标）"
                width="auto"
                value={segmentValue}
                segments={[
                  { value: "overview", label: "基础设置", icon: <NavAgentsIcon size={14} /> },
                  { value: "persona", label: "人设", icon: <SparklesLinedIcon size={14} /> },
                  { value: "tokens", label: "工作偏好", icon: <SlidersLinedIcon size={14} /> },
                ]}
                onValueChange={setSegmentValue}
              />
              <SegmentBar
                ariaLabel="内凹轨道分段器（计数与禁用项）"
                width="auto"
                value={segmentValue}
                segments={[
                  { value: "overview", label: "总览", count: 12 },
                  { value: "tokens", label: "设计变量", count: 9 },
                  { value: "motion", label: "微交互", count: 8 },
                  { value: "disabled", label: "禁用项", disabled: true },
                ]}
                onValueChange={setSegmentValue}
              />
              <SegmentBar
                ariaLabel="等宽紧凑分段器示例"
                size="compact"
                className="w-56"
                value={segmentValue}
                segments={[
                  { value: "overview", label: "浅色" },
                  { value: "tokens", label: "深色" },
                  { value: "motion", label: "跟随系统" },
                ]}
                onValueChange={setSegmentValue}
              />
              <ThemeSwitch
                checked={dark}
                onCheckedChange={setDark}
                ariaLabel="主视图主题切换"
              />
            </div>

            <div className="flex flex-col gap-2">
              <span className="type-meta font-medium text-[var(--text-secondary)]">
                FilterChips（双笔画 + 旋转为 ✓，切换零宽度跳动）
              </span>
              <FilterChips
                ariaLabel="组件能力筛选"
                value={chips}
                onValueChange={setChips}
                options={[
                  { value: "tokens", label: "Design Tokens" },
                  { value: "motion", label: "弹性动效" },
                  { value: "sound", label: "Web Audio 音效" },
                  { value: "a11y", label: "WCAG 2.2 AA" },
                  { value: "radix", label: "Radix 无障碍" },
                ]}
              />
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="flex flex-col gap-3 rounded-[var(--radius-input)] border border-[var(--card-edge)] bg-[var(--surface-quiet)] p-3.5">
                <label className="flex cursor-pointer items-center gap-2.5 type-small">
                  <Checkbox
                    checked={checkedA}
                    onCheckedChange={(v) => setCheckedA(Boolean(v))}
                  />
                  <span>勾选带弹性弹出与 SVG 路径绘制</span>
                </label>
                <label className="flex cursor-pointer items-center gap-2.5 type-small">
                  <Checkbox
                    checked={checkedB}
                    onCheckedChange={(v) => setCheckedB(v)}
                  />
                  <span>半选（Indeterminate）与点击切换</span>
                </label>
                <SettingRow
                  title="弹性开关（启用态）"
                  description="弹性滑块 + 可选微音效"
                  control={
                    <Switch
                      aria-label="阻尼开关示例 A"
                      checked={switchA}
                      onCheckedChange={setSwitchA}
                    />
                  }
                />
                <SettingRow
                  title="弹性开关（关闭态）"
                  description="纯平 1px 细边轨道与焦环清晰分离"
                  control={
                    <Switch
                      aria-label="阻尼开关示例 B"
                      checked={switchB}
                      onCheckedChange={setSwitchB}
                    />
                  }
                />
              </div>

              <div className="flex flex-col gap-3 rounded-[var(--radius-input)] border border-[var(--card-edge)] bg-[var(--surface-quiet)] p-3.5">
                <SearchInput
                  value={searchText}
                  onValueChange={setSearchText}
                  placeholder="搜索组件或 Token 名称"
                  clearLabel="清除搜索"
                />
                <FormField
                  label="邮箱校验示例（留空或乱填后点校验，观察轻摇与 0fr -> 1fr 无跳动展开）"
                  htmlFor="showcase-email"
                  required
                  error={emailError}
                  errorShakeKey={emailShakeKey}
                  hint="校验失败不会遮挡下方操作按钮"
                >
                  <div className="flex items-center gap-2">
                    <Input
                      id="showcase-email"
                      type="email"
                      value={email}
                      aria-invalid={Boolean(emailError)}
                      placeholder="name@example.com"
                      onChange={(event) => {
                        setEmail(event.target.value);
                        if (emailError) setEmailError(undefined);
                      }}
                    />
                    <Button type="button" size="sm" onClick={handleValidateEmail}>
                      校验
                    </Button>
                  </div>
                </FormField>
              </div>
            </div>

            <div className="flex flex-col gap-2.5">
              <span className="type-meta font-medium text-[var(--text-secondary)]">
                Progress 步进刻度条（支持鼠标拖拽划扫或方向键调节，伴随棘轮微音效）
              </span>
              <Progress
                variant="ticks"
                tone="brand"
                value={tickProgress}
                showLabel
                aria-label="可拖拽刻度进度条"
                onValueChange={setTickProgress}
              />
              <Progress variant="default" tone="ok" value={tickProgress} showLabel />
            </div>
          </CardContent>
        </Card>

        {/* 5. AI Workbench Components: AgentWorkingIndicator, ReasoningTrace & ReasoningLevelPicker */}
        <Card>
          <CardHeader>
            <p className="type-eyebrow text-[var(--text-tertiary)]">AI WORKBENCH / 07</p>
            <CardTitle>Agent 运行态、思考轨迹与推理强度选择器（RP-01 至 RP-13 交互实验室）</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-5">
            <div className="chat-pane flex flex-col gap-3 rounded-[var(--radius-card)] border border-[var(--card-edge)] p-4" style={{ backgroundColor: "var(--chat-canvas-bg)" }}>
              <span className="type-eyebrow text-[var(--text-tertiary)]">
                MESSAGES LIGHT / DARK CALIBRATION
              </span>
              <div className="flex justify-end">
                <div
                  className="px-4 py-2 text-[14px] leading-6"
                  style={{
                    borderRadius: "var(--chat-user-bubble-radius)",
                    background: "var(--chat-user-bubble-bg)",
                    color: "var(--chat-user-bubble-text)",
                    boxShadow: "var(--chat-user-bubble-shadow)",
                  }}
                >
                  你好
                </div>
              </div>
              <div className="flex justify-start">
                <div
                  className="max-w-[520px] px-4 py-2.5 text-[14px] leading-6"
                  style={{
                    borderRadius: "var(--chat-assistant-bubble-radius)",
                    background: "var(--chat-assistant-bubble-bg)",
                    color: "var(--chat-message-text)",
                  }}
                >
                  浅色与深色已按 Apple HIG 独立标定：浅色采用纯白阅读底、通透系统蓝气泡与轻盈灰底助手回复，行内代码如{" "}
                  <code
                    className="rounded-[var(--radius-badge)] border px-1.5 py-0.5 font-mono text-[12px]"
                    style={{
                      background: "var(--chat-inline-code-bg)",
                      borderColor: "var(--chat-inline-code-border)",
                      color: "var(--chat-inline-code-text)",
                    }}
                  >
                    --chat-user-bubble-bg
                  </code>{" "}
                  与{" "}
                  <a
                    href="#showcase-chat-link"
                    onClick={(event) => event.preventDefault()}
                    style={{ color: "var(--chat-link)" }}
                    className="underline underline-offset-2"
                  >
                    语义链接
                  </a>{" "}
                  均满足 WCAG AA 对比度。
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-input)] border border-[var(--card-edge)] bg-[var(--surface-quiet)] p-3.5">
              <AgentWorkingIndicator
                label="思考中"
                cycleLabels={["分析需求中", "检视 Token 变量", "校验组件契约", "准备交付结果"]}
                variant={workingVariant}
                trackElapsed
              />
              <SegmentBar
                ariaLabel="像素矩阵动画模式"
                size="compact"
                width="auto"
                value={workingVariant}
                segments={[
                  { value: "drive", label: "Drive" },
                  { value: "dots", label: "Dots" },
                  { value: "orbit", label: "Orbit" },
                ]}
                onValueChange={(next) => setWorkingVariant(next as AgentWorkingVariant)}
              />
            </div>

            <div className="rounded-[var(--radius-input)] border border-[var(--card-edge)] bg-[var(--surface-quiet)] p-3.5">
              <ReasoningTrace
                title={traceThinking ? "思考推理中" : "已完成思考（4 步）"}
                thinking={traceThinking}
                open={traceOpen}
                onOpenChange={setTraceOpen}
                steps={TRACE_STEPS.slice(0, traceShown)}
                trailing={
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    onClick={handleReplayTrace}
                  >
                    <RotateCcwIcon size={13} />
                    <span>重播步骤</span>
                  </Button>
                }
              />
            </div>

            <Separator />

            <div className="flex flex-col gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <SegmentBar
                  ariaLabel="模拟模型切换"
                  size="compact"
                  width="auto"
                  value={reasoningModel}
                  segments={[
                    { value: "compact-3", label: "3 档短标" },
                    { value: "detailed-5", label: "5 档含说明" },
                    { value: "single-1", label: "单档" },
                    { value: "empty-0", label: "无选项" },
                  ]}
                  onValueChange={handleSwitchReasoningModel}
                />
                <SegmentBar
                  ariaLabel="呈现方式"
                  size="compact"
                  width="auto"
                  value={reasoningPres}
                  segments={[
                    { value: "auto", label: "Auto" },
                    { value: "segmented", label: "Segmented" },
                    { value: "select", label: "Select" },
                  ]}
                  onValueChange={(v) => setReasoningPres(v as ReasoningLevelPresentation)}
                />
                <SegmentBar
                  ariaLabel="请求状态模拟"
                  size="compact"
                  width="auto"
                  value={reasoningStateMode}
                  segments={[
                    { value: "ready", label: "正常" },
                    { value: "loading", label: "加载中" },
                    { value: "saving", label: "保存中" },
                    { value: "error", label: "失败重试" },
                  ]}
                  onValueChange={(v) =>
                    setReasoningStateMode(v as "ready" | "loading" | "saving" | "error")
                  }
                />
                <label className="inline-flex cursor-pointer items-center gap-1.5 type-meta text-[var(--text-secondary)]">
                  <Checkbox
                    checked={reasoningNarrow}
                    onCheckedChange={(v) => setReasoningNarrow(Boolean(v))}
                  />
                  <span>260px 窄容器</span>
                </label>
              </div>

              <div
                className="rounded-[var(--radius-input)] border border-[var(--card-edge)] bg-[var(--surface-quiet)] p-3.5 transition-[max-width] duration-[var(--duration-surface)]"
                style={{ maxWidth: reasoningNarrow ? "260px" : "100%" }}
              >
                <p className="mb-2 type-meta text-[var(--text-tertiary)]">
                  当前模型：{activeModelSpec.name}（当前值：{reasoningValue ?? "无"}）
                </p>
                <ReasoningLevelPicker
                  modelId={reasoningModel}
                  options={activeModelSpec.options}
                  value={reasoningValue}
                  presentation={reasoningPres}
                  loading={reasoningStateMode === "loading"}
                  saving={reasoningStateMode === "saving"}
                  error={
                    reasoningStateMode === "error"
                      ? "无法获取模型推理能力，请稍后重试"
                      : undefined
                  }
                  onRetry={() => {
                    setReasoningStateMode("ready");
                    toast.success("已重新加载模型能力");
                  }}
                  onValueChange={(next) => {
                    setReasoningValue(next);
                    setReasoningFallbackNote("");
                  }}
                  labels={{
                    ariaLabel: "推理强度",
                    placeholder: "选择推理强度",
                    empty: "当前模型不支持手动调整推理强度",
                    retry: "重试",
                    saving: "保存中",
                    singleOptionHint: "模型固定档位",
                  }}
                />
                {reasoningFallbackNote ? (
                  <p className="mt-2 type-meta text-[var(--status-warning-strong)]">
                    {reasoningFallbackNote}
                  </p>
                ) : null}
              </div>

              <Separator />

              <div className="flex flex-col gap-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="m-0 text-[13px] font-medium text-[var(--text-primary)]">
                      ReasoningDialPicker（紧凑 Bayer 滑块弹层 R03 + I01 + M2 + C02 + S01）
                    </p>
                    <p className="m-0 type-meta text-[var(--text-tertiary)]">
                      用于模型栏与任务配置浮层：12/9/7/5.5px 同心圆角、钴蓝 × 暮光鸢尾 Bayer 织纹、连续物理滚筒标题与跟随模型复位键
                    </p>
                  </div>
                  <SegmentBar
                    ariaLabel="滑块模型档位切换"
                    size="compact"
                    width="auto"
                    value={dialModelKey}
                    segments={[
                      { value: "astra", label: "Astra 7档" },
                      { value: "claude", label: "Claude 4档" },
                    ]}
                    onValueChange={(next) => {
                      const key = next as "astra" | "claude";
                      setDialModelKey(key);
                      setDialEffort("");
                    }}
                  />
                </div>
                <div className="flex flex-wrap items-center gap-3 rounded-[var(--radius-input)] border border-[var(--card-edge)] bg-[var(--surface-quiet)] p-3.5">
                  <div className="w-[180px]">
                    <ReasoningDialPicker
                      value={dialEffort}
                      choices={
                        dialModelKey === "astra"
                          ? [
                              { value: "low", label: "Low" },
                              { value: "medium", label: "Medium" },
                              { value: "high", label: "High" },
                              { value: "xhigh", label: "Extra High" },
                              { value: "max", label: "Max" },
                              { value: "ultra", label: "Ultra" },
                              { value: "persistent", label: "Persistent" },
                            ]
                          : [
                              { value: "low", label: "Low" },
                              { value: "medium", label: "Medium" },
                              { value: "high", label: "High" },
                              { value: "max", label: "Max" },
                            ]
                      }
                      known
                      defaultValue={dialModelKey === "astra" ? "high" : "medium"}
                      modelLabel={dialModelKey === "astra" ? "GPT-6.3 Astra" : "Claude Opus 4.6"}
                      ariaLabel="推理强度"
                      defaultLabel="默认"
                      unsupportedTitle="当前模型不支持手动调整推理强度"
                      loadingText="正在读取推理档位…"
                      emptyKnownText="当前模型不支持手动调整推理强度"
                      emptyUnknownText="暂无预设推理档位"
                      triggerClassName={fieldTriggerClassName}
                      wrapperClassName="w-full"
                      onSelect={setDialEffort}
                    />
                  </div>
                  <span className="type-meta text-[var(--text-tertiary)]">
                    当前值：{dialEffort || "跟随模型默认"}
                  </span>
                </div>
              </div>
            </div>
          </CardContent>
        </Card>

        {/* 6. Status Badges & Semantic Empty State */}
        <Card>
          <CardHeader>
            <p className="type-eyebrow text-[var(--text-tertiary)]">STATUS & EMPTY / 08</p>
            <CardTitle>语义状态标签与零硬编码色空状态</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <div className="flex flex-wrap items-center gap-2">
              <StatusBadge tone="ok" label="在线" />
              <StatusBadge tone="running" label="运行中" />
              <StatusBadge tone="warn" label="待授权" />
              <StatusBadge tone="err" label="失败" />
              <StatusBadge tone="info" label="同步中" />
              <StatusBadge tone="idle" label="已休眠" />
              <StatusBadge tone="disabled" label="敬请期待" />
            </div>
            <Empty variant="boxed">
              <EmptyHeader>
                <EmptyMedia>
                  <EmptyIllo variant="agent" />
                </EmptyMedia>
                <EmptyTitle>已移除所有硬编码渐变色</EmptyTitle>
                <EmptyDescription>
                  EmptyIllo 现已完全消费 theme.css 语义变量，在浅色、深色与 10 套品牌色下表现一致。
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          </CardContent>
        </Card>

        <ErrorShowcase dark={dark} onDarkChange={setDark} />
      </main>
    </div>
    </DokodMotionProvider>
  );
}
