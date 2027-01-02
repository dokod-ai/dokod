import { registerWorkbenchError } from "../../../scripts/resolveWorkbenchError.mjs";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire, registerHooks } from "node:module";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const requireFromWeb = createRequire(new URL("../../../../package.json", import.meta.url));
const esbuild = requireFromWeb("esbuild") as typeof import("esbuild");

const I18N_STUB_URL =
  "data:text/javascript,export function t(key){return key;} export function getDokodLocale(){return 'en';} export function formatLocaleNumber(n){return String(n);} export function formatLocaleDateTime(v){return String(v ?? '');} export function useDokodI18n(){return {t, locale:'en'};}";
const STUB_COMPONENT_URL =
  "data:text/javascript,const C = () => null; export default C; export const BareIconButton = C; export const CopyStateIcon = C; export const useCopyFeedback = () => ({ copied: false, copy: C }); export const OverflowTooltip = C; export const QuickTooltip = C; export const HighlightedCode = C; export const RollingNumber = C; export const RollingText = C; export const Spinner = C; export const playUiSound = () => {}; export const AgentNavigationIcon = C; export const AgentMarkdownArtifactContext = {}; export const AgentMarkdownArtifactFooterContext = {}; export const AgentMarkdownMediaPreviewContext = {}; export const AgentMessageMarkdown = C; export const useArtifactMediaLoader = () => null; export const usePreviewMediaRef = () => null;";
const STUB_ICONS_URL =
  "data:text/javascript,const I = () => null; export const ArrowRightIcon = I; export const AskLinedIcon = I; export const ConnectorLinedIcon = I; export const CopyIcon = I; export const EditIcon = I; export const FailedLinedIcon = I; export const FileTextIcon = I; export const ImageGenerateIcon = I; export const SearchIcon = I; export const SuccessLinedIcon = I; export const TaskIcon = I; export const TerminalLinedIcon = I; export const ThinkingIcon = I; export const TodoLinedIcon = I; export const ToolsIcon = I; export const WebIcon = I;";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.endsWith("/i18n") || specifier === "../../i18n" || specifier === "../../../i18n") {
      return { url: I18N_STUB_URL, shortCircuit: true };
    }
    if (specifier === "@dokod/ui-system/icons/system-icons") {
      return { url: STUB_ICONS_URL, shortCircuit: true };
    }
    if (
      specifier.startsWith("@dokod/ui-system/") ||
      specifier === "../useCopyFeedback" ||
      specifier === "../QuickTooltip" ||
      specifier === "../WorkbenchSurfaceIcons" ||
      specifier === "./ChatMarkdown"
    ) {
      return { url: STUB_COMPONENT_URL, shortCircuit: true };
    }
    if (
      (specifier.startsWith("./") || specifier.startsWith("../")) &&
      !/\.[a-z0-9]+$/i.test(specifier) &&
      context.parentURL?.startsWith("file:")
    ) {
      const base = new URL(specifier, context.parentURL);
      for (const candidate of [
        `${base.href}.tsx`,
        `${base.href}.ts`,
        `${base.href}/index.tsx`,
        `${base.href}/index.ts`,
      ]) {
        if (existsSync(fileURLToPath(candidate))) {
          return { url: pathToFileURL(fileURLToPath(candidate)).href, shortCircuit: true };
        }
      }
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url.startsWith("file:")) {
      const parsed = new URL(url);
      if (parsed.pathname.endsWith(".css")) {
        return { format: "module", source: "export default '';", shortCircuit: true };
      }
      if (
        (parsed.pathname.endsWith(".tsx") || parsed.pathname.endsWith(".ts")) &&
        !parsed.pathname.includes("/node_modules/")
      ) {
        const filePath = fileURLToPath(parsed);
        const source = readFileSync(filePath, "utf8");
        const transformed = esbuild.transformSync(source, {
          loader: parsed.pathname.endsWith(".tsx") ? "tsx" : "ts",
          jsx: "automatic",
          format: "esm",
          sourcefile: filePath,
          target: "es2022",
        });
        return { format: "module", source: transformed.code, shortCircuit: true };
      }
    }
    return nextLoad(url, context);
  },
});
registerWorkbenchError();

const { describeRunningActivity, ToolResult, toolDisplay } = await import("./ToolResult.tsx");
const { ChatExpansionContext } = await import("./expansionState.ts");
const { createElement } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");

describe("describeRunningActivity", () => {
  it("uses the active tool label, then the finished tool fallback, then newer reasoning", () => {
    const translate = (key: string) => key;
    const tool = {
      id: "m-tool",
      threadId: "t-1",
      runId: "r-1",
      commandId: "",
      ordinal: "1",
      version: "1",
      role: "assistant",
      kind: "tool_call",
      status: "running",
    };
    const finishedTool = { ...tool, status: "completed" };
    const commentary = {
      ...tool,
      id: "m-commentary",
      ordinal: "2",
      kind: "text",
      textBody: { text: "Reviewing the output" },
      semantics: { userVisibleAssistantResponse: false },
    };
    const reasoning = {
      ...tool,
      id: "m-reasoning",
      ordinal: "3",
      kind: "reasoning",
      status: "working",
    };

    assert.equal(
      describeRunningActivity([tool, commentary, reasoning], "r-1", translate).label,
      "common.chat.tool.progress.runningTool",
    );
    assert.equal(
      describeRunningActivity([finishedTool], "r-1", translate).fallbackLabel,
      "common.chat.tool.progress.synthesizing",
    );
    assert.equal(
      describeRunningActivity([finishedTool, commentary, reasoning], "r-1", translate).label,
      "common.chat.tool.progress.thinking",
    );
  });

  it("excludes interrupted commentary from attempt 1 on a retried active Run", () => {
    const translate = (key: string) => key;
    const interruptedCommentary = {
      id: "m-int",
      threadId: "t-1",
      runId: "r-1",
      ordinal: "1",
      version: "1",
      role: "assistant",
      kind: "text",
      status: "interrupted",
      semantics: { userVisibleAssistantResponse: false },
      textBody: { text: "Attempt 1 interrupted commentary" },
    } as never;

    const summary = describeRunningActivity([interruptedCommentary], "r-1", translate as never);
    assert.equal(summary.label, undefined);
    assert.equal(summary.activity, undefined);
    assert.equal(summary.hasActiveTool, false);
    assert.equal(summary.hasFinishedTool, false);

    // Running commentary on attempt 2 still reports live "responding".
    const runningCommentary = {
      id: "m-live",
      threadId: "t-1",
      runId: "r-1",
      ordinal: "2",
      version: "2",
      role: "assistant",
      kind: "text",
      status: "running",
      semantics: { userVisibleAssistantResponse: false },
      textBody: { text: "Retrying work cleanly" },
    } as never;

    const liveSummary = describeRunningActivity(
      [interruptedCommentary, runningCommentary],
      "r-1",
      translate as never,
    );
    assert.equal(liveSummary.activity, "responding");
    assert.equal(liveSummary.label, "Retrying work cleanly");
  });

  it("suppresses fallback status and responding avatar after completed assistant_reply_skip while keeping normal reply/tool turns", () => {
    const translate = (key: string) => key;
    const mcpTool = (id: string, ordinal: number, tool: string, status = "completed") =>
      ({
        id,
        threadId: "t-1",
        runId: "r-1",
        commandId: "",
        ordinal: String(ordinal),
        version: "1",
        role: "assistant",
        kind: "tool_call",
        status,
        agentItem: {
          item: {
            mcpToolCall: {
              server: "dokod",
              tool,
              input: tool === "assistant_reply_skip" ? { to: ["r1"] } : {},
            },
          },
        },
      }) as never;

    // 1. Running assistant_reply_skip shows non-responding wrap-up copy.
    const runningSkip = describeRunningActivity(
      [mcpTool("m-send", 1, "thread_send", "completed"), mcpTool("m-skip", 2, "assistant_reply_skip", "running")],
      "r-1",
      translate as never,
    );
    assert.equal(runningSkip.hasActiveTool, true);
    assert.equal(runningSkip.label, "common.chat.tool.progress.skippingReply");
    assert.equal(runningSkip.activity, "working");
    assert.equal(runningSkip.skippingReply, true);

    // 2. Completed thread_send + assistant_reply_skip suppresses synthesizing/preparingReply and responding avatar.
    const completedSkip = describeRunningActivity(
      [mcpTool("m-send", 1, "thread_send", "completed"), mcpTool("m-skip", 2, "assistant_reply_skip", "completed")],
      "r-1",
      translate as never,
    );
    assert.equal(completedSkip.hasActiveTool, false);
    assert.equal(completedSkip.hasFinishedTool, false);
    assert.equal(completedSkip.replySkipped, true);
    assert.equal(completedSkip.label, undefined);
    assert.equal(completedSkip.fallbackLabel, undefined);
    assert.equal(completedSkip.activity, undefined);

    // 3. Failed assistant_reply_skip does NOT suppress fallback (Router may recover/retry).
    const failedSkip = describeRunningActivity(
      [mcpTool("m-send", 1, "thread_send", "completed"), mcpTool("m-skip", 2, "assistant_reply_skip", "failed")],
      "r-1",
      translate as never,
    );
    assert.equal(failedSkip.hasFinishedTool, true);
    assert.equal(failedSkip.replySkipped, undefined);
    assert.equal(failedSkip.fallbackLabel, "common.chat.tool.progress.synthesizing");
    assert.equal(failedSkip.activity, "responding");

    // 4. Newer reasoning or tool after assistant_reply_skip (multi-input turn) resumes normal status.
    const reasoningAfterSkip = describeRunningActivity(
      [
        mcpTool("m-skip", 1, "assistant_reply_skip", "completed"),
        {
          id: "m-reason",
          threadId: "t-1",
          runId: "r-1",
          ordinal: "2",
          version: "1",
          role: "assistant",
          kind: "reasoning",
          status: "running",
        } as never,
      ],
      "r-1",
      translate as never,
    );
    assert.equal(reasoningAfterSkip.label, "common.chat.tool.progress.thinking");
    assert.equal(reasoningAfterSkip.activity, "thinking");
    assert.equal(reasoningAfterSkip.replySkipped, undefined);
    assert.equal(reasoningAfterSkip.hasFinishedTool, false, "a skip is not work to keep showing");

    // Once the skip finished every input of the Run, trailing reasoning only closes it.
    const reasoningAfterSettledSkip = describeRunningActivity(
      [
        mcpTool("m-send", 1, "thread_send", "completed"),
        mcpTool("m-skip", 2, "assistant_reply_skip", "completed"),
        {
          id: "m-reason", threadId: "t-1", runId: "r-1", ordinal: "3", version: "1",
          role: "assistant", kind: "reasoning", status: "running",
        } as never,
      ],
      "r-1",
      translate as never,
      { runSettled: true },
    );
    assert.deepEqual(reasoningAfterSettledSkip, { hasActiveTool: false, hasFinishedTool: false, replySkipped: true });

    const toolAfterSkip = describeRunningActivity(
      [mcpTool("m-skip", 1, "assistant_reply_skip", "completed"), mcpTool("m-read", 2, "thread_read", "completed")],
      "r-1",
      translate as never,
    );
    assert.equal(toolAfterSkip.hasFinishedTool, true);
    assert.equal(toolAfterSkip.fallbackLabel, "common.chat.tool.progress.synthesizing");
    assert.equal(toolAfterSkip.activity, "responding");

    // 5. Normal assistant_reply and delegation turns still keep their fallback labels & responding activity.
    const normalReply = describeRunningActivity(
      [mcpTool("m-reply", 1, "assistant_reply", "completed")],
      "r-1",
      translate as never,
    );
    assert.equal(normalReply.hasFinishedTool, true);
    assert.equal(normalReply.fallbackLabel, "common.chat.tool.progress.synthesizing");
    assert.equal(normalReply.activity, "responding");

    const normalDelegation = describeRunningActivity(
      [mcpTool("m-send", 1, "thread_send", "completed")],
      "r-1",
      translate as never,
    );
    assert.equal(normalDelegation.hasFinishedTool, true);
    assert.equal(normalDelegation.fallbackLabel, "common.chat.tool.progress.preparingReply");
    assert.equal(normalDelegation.activity, "responding");
  });

  it("reports running root compaction as active status and completed compaction as finished work", () => {
    const translate = (key: string) => key;
    const runningCompaction = {
      id: "m-compact-1",
      threadId: "t-1",
      runId: "r-1",
      commandId: "",
      ordinal: "1",
      version: "1",
      role: "system",
      kind: "agent_system_notice",
      status: "running",
      agentItem: { item: { compaction: {} } },
    };
    const running = describeRunningActivity([runningCompaction as never], "r-1", translate as never);
    assert.equal(running.hasActiveTool, true);
    assert.equal(running.label, "common.chat.messages.contextCompacting");
    assert.equal(running.activity, "thinking");

    const childCompaction = {
      ...runningCompaction,
      id: "m-compact-child",
      child: { agentSessionId: "sub-1" },
    };
    const ignoredChild = describeRunningActivity([childCompaction as never], "r-1", translate as never);
    assert.equal(ignoredChild.hasActiveTool, false);
    assert.equal(ignoredChild.label, undefined);

    const completedCompaction = { ...runningCompaction, status: "completed" };
    const completed = describeRunningActivity([completedCompaction as never], "r-1", translate as never);
    assert.equal(completed.hasActiveTool, false);
    assert.equal(completed.hasFinishedTool, true);
    assert.equal(completed.fallbackLabel, "common.chat.tool.progress.synthesizing");
  });

  it("surfaces attached subagent progress and result on otherTool calls such as SendMessage", () => {
    const translate = (key: string) => key;
    const running = toolDisplay(
      { otherTool: { name: "SendMessage", input: { to: "worker" } } } as never,
      translate as never,
      { name: "Long work", state: "SUBAGENT_STATE_RUNNING", progress: "Answering again" } as never,
      "completed",
      { includeDetail: true },
    );
    assert.equal(running.name, "SendMessage");
    assert.equal(running.summary, "Answering again");

    const done = toolDisplay(
      { otherTool: { name: "SendMessage", input: { to: "worker" } } } as never,
      translate as never,
      { name: "Long work", state: "SUBAGENT_STATE_COMPLETED", result: "Second answer" } as never,
      "completed",
      { includeDetail: true },
    );
    assert.deepEqual(done.detail, { input: { to: "worker" }, output: "Second answer" });
  });
});

describe("ToolResult of a failed subagent", () => {
  const raw = "spawn ENOENT: /usr/bin/agent exited with code 127";
  const render = (failure: object, item: object) =>
    renderToStaticMarkup(
      createElement(
        ChatExpansionContext.Provider,
        { value: { threadId: "t-1", isExpanded: () => true, setExpanded: () => {} } },
        createElement(ToolResult, {
          message: {
            id: "m-1",
            status: "failed",
            toolDetailLoaded: true,
            agentItem: { item, subagent: { name: "Research", state: "SUBAGENT_STATE_FAILED", failure } },
          } as never,
        }),
      ),
    );

  for (const [call, item] of Object.entries({
    "subagent call": { subagentCall: { name: "Research", prompt: "Look it up" } },
    "call of another tool": { otherTool: { name: "SendMessage", input: { to: "worker" } } },
  })) {
    it(`words the reason instead of showing the recorded message on a ${call}`, () => {
      const known = render({ class: "FAILURE_CLASS_USAGE_LIMIT", message: raw }, item);
      assert.match(known, /common\.chat\.failures\.usageLimit/);
      assert.ok(!known.includes("ENOENT"));

      for (const unexplained of ["FAILURE_CLASS_UNKNOWN", "FAILURE_CLASS_ADDED_LATER"]) {
        const html = render({ class: unexplained, message: raw }, item);
        assert.match(html, /role="alert"[^>]*><div[^>]*>common\.chat\.tool\.status\.failed</);
        assert.ok(!html.includes("ENOENT"));
      }
    });
  }
});
