import type { WorkbenchSurface } from "../../agent/contract";
import { t } from "../../../i18n";
import { PALETTE_ACTION_GROUPS, type PaletteActionGroup } from "./actionGroups";

export { PALETTE_ACTION_GROUPS, type PaletteActionGroup };

export type PaletteAction =
  | {
      readonly id: string;
      readonly kind: "surface";
      readonly group?: PaletteActionGroup;
      readonly label: string;
      readonly hint?: string;
      readonly keywords?: readonly string[];
      /** Already visible in the default layout: listed only when a query matches it. */
      readonly searchOnly?: boolean;
      /** A surface of the primary navigation, which is also where the action's icon comes from. */
      readonly surface: WorkbenchSurface;
    }
  | {
      readonly id:
        | "createProject"
        | "openArchivedHistory"
        | "openPromptTemplates"
        | "connectLocalMac"
        | "createAutomation"
        | "openAssistantMemory"
        | "openPersona"
        | "openProactive"
        | "manageWorkflows"
        | "openLiveWall"
        | "assistantSettings"
        | "assistantPreferences"
        | "openSkills"
        | "openShortcuts"
        | "settings"
        | "settingsAppearance"
        | "settingsVoice"
        | "toggleTheme"
        | "toggleSidebar";
      readonly kind:
        | "createProject"
        | "openArchivedHistory"
        | "openPromptTemplates"
        | "connectLocalMac"
        | "createAutomation"
        | "openAssistantMemory"
        | "openPersona"
        | "openProactive"
        | "manageWorkflows"
        | "openLiveWall"
        | "assistantSettings"
        | "assistantPreferences"
        | "openSkills"
        | "openShortcuts"
        | "settings"
        | "settingsAppearance"
        | "settingsVoice"
        | "toggleTheme"
        | "toggleSidebar";
      readonly group?: PaletteActionGroup;
      readonly label: string;
      readonly hint?: string;
      readonly keywords?: readonly string[];
      /** Already visible in the default layout: listed only when a query matches it. */
      readonly searchOnly?: boolean;
    };

const WORD_BOUNDARY_RE = /[\s\-_/:.]/;

/**
 * Scores a single lowercased term against one candidate string.
 * Tiers: exact prefix (400+) > word boundary (300+) > substring (200+) > ordered subsequence (1-160).
 * Returns 0 when the term does not match.
 */
export function scoreFuzzyTerm(candidate: string, term: string): number {
  const needle = term.toLocaleLowerCase();
  if (!needle) return 0;
  const text = candidate.toLocaleLowerCase();
  if (!text) return 0;

  const index = text.indexOf(needle);
  if (index === 0) {
    return 400 + Math.min(50, Math.round((needle.length / Math.max(1, text.length)) * 50));
  }
  if (index > 0) {
    if (WORD_BOUNDARY_RE.test(text[index - 1]!)) {
      return 300 - Math.min(40, index);
    }
    return 200 - Math.min(40, index);
  }

  if (needle.length < 2) return 0;

  let cursor = 0;
  let firstIdx = -1;
  let prevIdx = -2;
  let consecutive = 0;
  let boundaries = 0;
  for (let i = 0; i < needle.length; i += 1) {
    const ch = needle[i]!;
    const found = text.indexOf(ch, cursor);
    if (found < 0) return 0;
    if (firstIdx < 0) firstIdx = found;
    if (found === prevIdx + 1) consecutive += 1;
    if (found === 0 || WORD_BOUNDARY_RE.test(text[found - 1]!)) boundaries += 1;
    prevIdx = found;
    cursor = found + 1;
  }

  const span = prevIdx - firstIdx + 1;
  const compactness = needle.length / Math.max(1, span);
  return Math.max(
    1,
    Math.round(60 + compactness * 50 + consecutive * 6 + boundaries * 10 - Math.min(30, firstIdx)),
  );
}

/**
 * Scores candidate fields against all search terms; every term must match at least one field.
 * The first field receives a small priority bonus (e.g. primary label over alias keywords).
 */
export function scoreFuzzyFields(
  fields: readonly string[],
  terms: readonly string[],
  primaryBonus = 30,
): number {
  if (!terms.length) return 0;
  let total = 0;
  for (const term of terms) {
    let best = 0;
    for (let i = 0; i < fields.length; i += 1) {
      const score = scoreFuzzyTerm(fields[i]!, term);
      if (score <= 0) continue;
      const weighted = i === 0 ? score + primaryBonus : score;
      if (weighted > best) best = weighted;
    }
    if (best <= 0) return 0;
    total += best;
  }
  return total;
}

type PaletteSurfaceKey =
  | "home"
  | "channels"
  | "connectors"
  | "computers"
  | "workspaces"
  | "automations"
  | "assets"
  | "usage";

interface SurfaceActionSpec {
  readonly id: string;
  readonly surface: WorkbenchSurface;
  readonly labelKey?: string;
  readonly hintKey?: string;
  readonly keywords: readonly string[];
}

const surfaceActionSpecs: Readonly<Record<PaletteSurfaceKey, SurfaceActionSpec>> = {
  home: {
    id: "home",
    surface: "home",
    keywords: [
      "doko", "home", "assistant", "chat", "inbox",
      "首页", "助理", "对话",
      "shouye", "sy", "zhuli", "zl", "duihua", "dh",
    ],
  },
  channels: {
    id: "channels",
    surface: "channels",
    labelKey: "common.commandPalette.actionChannels",
    hintKey: "common.commandPalette.hintChannels",
    keywords: [
      "im", "channels", "feishu", "lark", "slack", "telegram", "discord", "mobile", "remote",
      "飞书", "IM连接", "消息渠道", "连接", "免远控", "手机", "远程", "出门", "不在电脑旁",
      "fs", "qudao", "qd", "myk", "sj", "yc", "cm", "shouji", "yuancheng", "chumen",
    ],
  },
  connectors: {
    id: "connectors",
    surface: "connectors",
    hintKey: "common.commandPalette.hintConnectors",
    keywords: [
      "extensions", "connectors", "skills", "mcp", "plugins", "github", "gmail",
      "扩展", "连接器", "技能", "插件", "邮箱", "日历",
      "kuozhan", "kz", "lianjieqi", "ljq", "jineng", "jn", "chajian", "cj",
    ],
  },
  computers: {
    id: "computers",
    surface: "computers",
    keywords: [
      "agents", "computers", "claude", "codex",
      "主机", "代理", "官方订阅",
      "zhuji", "zj", "daili", "dl",
    ],
  },
  workspaces: {
    id: "workspaces",
    surface: "workspaces",
    hintKey: "common.commandPalette.hintWorkspaces",
    keywords: [
      "workspaces", "sandbox", "linux", "macos", "terminal", "cloud", "local",
      "工作区", "电脑", "云电脑", "终端", "沙箱", "多机", "扩机",
      "gongzuoqu", "gzq", "diannao", "dn", "zhongduan", "zd", "shaxiang", "sx", "duoji", "dj",
    ],
  },
  automations: {
    id: "automations",
    surface: "automations",
    hintKey: "common.commandPalette.hintAutomations",
    keywords: [
      "automations", "schedule", "cron", "trigger", "workflow", "github", "pr", "ci",
      "自动化", "定时", "触发器", "巡检", "监控", "每天", "周报",
      "zidonghua", "zdh", "dingshi", "ds", "chufaqi", "cfq", "xunjian", "xj", "jiankong", "jk",
    ],
  },
  assets: {
    id: "assets",
    surface: "assets",
    hintKey: "common.commandPalette.hintAssets",
    keywords: [
      "drive", "files", "assets", "documents", "upload", "share",
      "云盘", "文件", "资料", "共享", "上传",
      "yunpan", "yp", "wenjian", "wj", "ziliao", "zl", "shangchuan", "sc",
    ],
  },
  usage: {
    id: "usage",
    surface: "usage",
    keywords: [
      "model usage", "usage", "token", "tokens", "quota", "credits", "cost", "spend",
      "模型用量", "用量", "额度", "花了多少", "消耗", "积分",
      "moxingyongliang", "mxyl", "yongliang", "yl", "edu", "ed",
    ],
  },
};

function buildSurfaceAction(
  key: PaletteSurfaceKey,
  group: PaletteActionGroup,
): Extract<PaletteAction, { kind: "surface" }> {
  const { id, surface, labelKey, hintKey, keywords } = surfaceActionSpecs[key];
  return {
    id,
    kind: "surface",
    group,
    label: t(labelKey ?? `common.nav.${surface}`),
    ...(hintKey ? { hint: t(hintKey) } : {}),
    keywords,
    surface,
    ...(key === "assets" || key === "usage" ? {} : { searchOnly: true }),
  };
}

const ASSISTANT_SETTINGS_KEYWORDS: readonly string[] = [
  "doko",
  "assistant",
  "bot",
  "settings",
  "router",
  "agent",
  "model",
  "channel",
  "memory",
  "persona",
  "profile",
  "style",
  "助理",
  "设置",
  "配置",
  "模型",
  "渠道",
  "记忆",
  "性格",
  "人设",
  "风格",
  "关于你",
  "zhulishezhi",
  "zlsz",
  "zhuli",
  "zl",
  "shezhi",
  "sz",
  "peizhi",
  "pz",
  "moxing",
  "mx",
  "qudao",
  "qd",
  "jiyi",
  "jy",
];

const SETTINGS_KEYWORDS: readonly string[] = [
  "settings",
  "preferences",
  "account",
  "language",
  "timezone",
  "appearance",
  "theme",
  "dark",
  "light",
  "font",
  "size",
  "width",
  "navigation",
  "feature bar",
  "设置",
  "账户",
  "账号",
  "偏好",
  "派活",
  "推送",
  "语言",
  "时区",
  "深浅模式",
  "字号",
  "宽度",
  "外观",
  "导航",
  "功能栏",
  "gongnenglan",
  "gnl",
  "shezhi",
  "sz",
  "zhanghu",
  "zh",
  "gongneng",
  "gn",
  "pianhao",
  "ph",
  "paihuo",
  "tuisong",
  "yuyan",
  "yy",
  "shenqian",
  "sq",
  "zihao",
  "kuandu",
  "kd",
  "waiguan",
  "wg",
  "daohang",
  "dh",
];

const APPEARANCE_SETTINGS_KEYWORDS: readonly string[] = [
  "messages",
  "message",
  "notifications",
  "notification",
  "appearance",
  "sound",
  "chime",
  "bubble",
  "bubbles",
  "chat",
  "conversation",
  "display",
  "消息",
  "通知",
  "桌面通知",
  "外观",
  "音效",
  "交互音效",
  "提示音",
  "任务完成提示音",
  "对话",
  "气泡",
  "xiaoxi",
  "xx",
  "tongzhi",
  "tz",
  "waiguan",
  "wg",
  "yinxiao",
  "yx",
  "tishiyin",
  "tsy",
  "qipao",
  "qp",
];

const TOGGLE_THEME_KEYWORDS: readonly string[] = [
  "theme",
  "dark",
  "light",
  "mode",
  "appearance",
  "主题",
  "深色",
  "浅色",
  "暗黑",
  "外观",
  "zhuti",
  "zt",
  "shense",
  "ss",
  "qianse",
  "qs",
  "anhei",
  "ah",
  "waiguan",
  "wg",
  "qiehuanzhuti",
  "qhzt",
];

const TOGGLE_SIDEBAR_KEYWORDS: readonly string[] = [
  "sidebar",
  "rail",
  "navigation",
  "collapse",
  "expand",
  "侧边栏",
  "导航栏",
  "折叠",
  "展开",
  "cebianlan",
  "cbl",
  "daohanglan",
  "dhl",
  "zhedie",
  "zd",
  "zhankai",
  "zk",
];

/**
 * Ordered by module priority (`PALETTE_ACTION_GROUPS`), and within each module
 * from highest-frequency direct actions to secondary entries. Entries the default
 * layout already shows (sidebar pages, new project, rail toggle) are `searchOnly`.
 */
export function getPaletteActions(): readonly PaletteAction[] {
  return [
    // 1. Conversations & tasks (daily core workflow)
    {
      id: "createProject",
      kind: "createProject" as const,
      group: "tasks",
      label: t("assistant.routerConversations.newTabLabel"),
      keywords: ["new", "project", "tab", "thread", "create", "新建", "新项目", "侧聊", "对话"],
      searchOnly: true,
    },
    {
      id: "openLiveWall",
      kind: "openLiveWall" as const,
      group: "tasks",
      label: t("common.commandPalette.actionOpenLiveWall"),
      hint: t("common.commandPalette.hintOpenLiveWall"),
      keywords: [
        "live", "wall", "overview", "concurrent", "parallel", "monitor", "running", "tasks",
        "实时总览", "并发", "并行", "监控墙", "任务大盘", "多任务", "实时进度",
        "shishi", "ss", "zonglan", "zl", "bingfa", "bf", "bingxing", "bx", "sszl",
      ],
    },
    {
      id: "openPromptTemplates",
      kind: "openPromptTemplates" as const,
      group: "tasks",
      label: t("common.commandPalette.actionOpenPromptTemplates"),
      hint: t("common.commandPalette.hintOpenPromptTemplates"),
      keywords: [
        "templates", "prompts", "prompt", "slash", "examples", "library",
        "模板", "模板广场", "提示词", "快捷提示词", "示例", "斜杠", "常用指令",
        "moban", "mb", "mbgc", "tishici", "tsc", "shili", "sl",
      ],
    },
    {
      id: "manageWorkflows",
      kind: "manageWorkflows" as const,
      group: "tasks",
      label: t("common.commandPalette.actionManageWorkflows"),
      keywords: ["workflow", "workflows", "工作流", "管理工作流", "$", "gongzuoliu", "gzl"],
    },
    buildSurfaceAction("home", "tasks"),
    buildSurfaceAction("assets", "tasks"),
    {
      id: "openArchivedHistory",
      kind: "openArchivedHistory" as const,
      group: "tasks",
      label: t("assistant.ux.historyTitle"),
      keywords: ["archived", "history", "projects", "past", "old", "归档", "历史", "历史记录", "已归档", "旧对话", "lishi", "ls", "guidang", "gd"],
    },

    // 2. Computers & Agents (execution environments)
    {
      id: "connectLocalMac",
      kind: "connectLocalMac" as const,
      group: "compute",
      label: t("common.commandPalette.actionConnectLocalMac"),
      hint: t("common.commandPalette.hintConnectLocalMac"),
      keywords: [
        "mac", "macos", "local", "connect", "computer", "desktop", "xcode",
        "接入本地", "本地电脑", "本机", "连电脑", "苹果电脑", "本地工作区",
        "bendi", "bd", "benji", "bj", "ldn", "macbook", "jieru", "jr",
      ],
    },
    buildSurfaceAction("workspaces", "compute"),
    buildSurfaceAction("computers", "compute"),

    // 3. Automation & extensions (triggers, IM channels, connectors, skills)
    {
      id: "createAutomation",
      kind: "createAutomation" as const,
      group: "integrations",
      label: t("common.commandPalette.actionCreateAutomation"),
      hint: t("common.commandPalette.hintCreateAutomation"),
      keywords: [
        "automation", "create", "schedule", "cron", "github", "pr", "ci", "watch", "daily",
        "新建自动化", "定时任务", "每日巡检", "盯PR", "监控CI", "自动评审", "后台巡检",
        "dingshi", "ds", "xunjian", "xj", "jiankong", "jk", "zdh", "xjzdh",
      ],
    },
    buildSurfaceAction("automations", "integrations"),
    buildSurfaceAction("channels", "integrations"),
    buildSurfaceAction("connectors", "integrations"),
    {
      id: "openSkills",
      kind: "openSkills" as const,
      group: "integrations",
      label: `${t("common.nav.connectors")} — ${t("common.chat.composer.slash.skillsTitle")}`,
      hint: t("common.commandPalette.hintOpenSkills"),
      keywords: ["skills", "skill", "import", "技能", "导入技能", "扩展", "jineng", "jn"],
    },

    // 4. doko preferences (memory, dispatch routing, assistant settings)
    {
      id: "openAssistantMemory",
      kind: "openAssistantMemory" as const,
      group: "assistant",
      label: t("common.commandPalette.actionOpenAssistantMemory"),
      hint: t("common.commandPalette.hintOpenAssistantMemory"),
      keywords: [
        "memory", "profile", "habit", "remember", "rules", "user",
        "长期记忆", "记忆", "记住习惯", "画像", "协作偏好",
        "jiyi", "jy", "cqjy", "xiguan", "xg", "huaxiang", "hx",
      ],
    },
    {
      id: "openPersona",
      kind: "openPersona" as const,
      group: "assistant",
      label: t("common.commandPalette.actionSwitchPersona"),
      keywords: [
        "persona", "personality", "soul", "style", "tone",
        "性格", "切换性格", "人设", "切换人设", "风格", "回复风格", "语气", "xingge", "xg", "renshe", "rs", "fengge", "fg",
      ],
    },
    {
      id: "openProactive",
      kind: "openProactive" as const,
      group: "assistant",
      label: t("assistant.settings.tabs.proactive"),
      keywords: [
        "proactive", "suggestions", "reminder", "remind",
        "顺便提醒", "主动建议", "提醒", "建议", "zhudongjianyi", "zdjy", "tixing", "tx", "sbtx",
      ],
    },
    {
      id: "assistantPreferences",
      kind: "assistantPreferences" as const,
      group: "assistant",
      label: t("common.commandPalette.actionAssistantPreferences"),
      hint: t("common.commandPalette.hintAssistantPreferences"),
      keywords: [
        "routing", "dispatch", "preference", "agent", "model", "workspace", "cheap", "fast",
        "工作偏好", "派活", "偏好", "分派", "路由", "模型路由", "便宜模型", "省钱", "快模型", "默认模型",
        "paihuo", "ph", "luyou", "ly", "pianyi", "py", "shengqian", "sq", "moxing", "mx",
      ],
    },
    {
      id: "assistantSettings",
      kind: "assistantSettings" as const,
      group: "assistant",
      label: t("assistant.settings.tabsAria"),
      keywords: ASSISTANT_SETTINGS_KEYWORDS,
    },

    // 5. Interface & system (quick UI toggles, account settings, help)
    {
      id: "toggleTheme",
      kind: "toggleTheme" as const,
      group: "system",
      label: t("common.commandPalette.actionToggleTheme"),
      keywords: TOGGLE_THEME_KEYWORDS,
    },
    {
      id: "toggleSidebar",
      kind: "toggleSidebar" as const,
      group: "system",
      label: t("common.commandPalette.actionToggleSidebar"),
      keywords: TOGGLE_SIDEBAR_KEYWORDS,
      searchOnly: true,
    },
    {
      id: "settings",
      kind: "settings" as const,
      group: "system",
      label: `${t("settings.title")} — ${t("settings.sections.general")}`,
      keywords: SETTINGS_KEYWORDS,
    },
    {
      id: "settingsAppearance",
      kind: "settingsAppearance" as const,
      group: "system",
      label: `${t("settings.title")} — ${t("settings.sections.appearance")}`,
      keywords: APPEARANCE_SETTINGS_KEYWORDS,
    },
    buildSurfaceAction("usage", "system"),
    {
      id: "settingsVoice",
      kind: "settingsVoice" as const,
      group: "system",
      label: `${t("settings.title")} — ${t("settings.voice.label")}`,
      keywords: [
        "voice", "voice input", "microphone", "mic", "speech", "dictation",
        "语音", "语音输入", "语音语言", "麦克风", "听写", "yuyin", "yy", "maikefeng", "mkf",
      ],
    },
    {
      id: "openShortcuts",
      kind: "openShortcuts" as const,
      group: "system",
      label: t("common.shortcuts.title"),
      keywords: ["shortcuts", "keyboard", "hotkeys", "keys", "help", "快捷键", "热键", "帮助", "kuaijiejian", "kjj"],
    },
  ];
}

export function matchActions(terms: readonly string[]): readonly PaletteAction[] {
  const scored: { action: PaletteAction; score: number; index: number }[] = [];
  const actions = getPaletteActions();
  for (let index = 0; index < actions.length; index += 1) {
    const action = actions[index]!;
    const fields = [
      action.label,
      ...(action.hint ? [action.hint] : []),
      ...(action.keywords ?? []),
    ];
    const score = scoreFuzzyFields(fields, terms);
    if (score > 0) {
      scored.push({ action, score, index });
    }
  }
  scored.sort((a, b) => b.score - a.score || a.index - b.index);
  return scored.map(entry => entry.action);
}
