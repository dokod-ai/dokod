import assert from "node:assert/strict";
import { createRequire, registerHooks } from "node:module";
import { after, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const { JSDOM } = await import("jsdom");
const dom = new JSDOM("<!doctype html><body><main></main></body>", {
  url: "https://example.test/workbench/",
  pretendToBeVisual: true,
});
const { window } = dom;
for (const key of [
  "window",
  "document",
  "navigator",
  "Node",
  "HTMLElement",
  "HTMLInputElement",
  "HTMLButtonElement",
  "SVGElement",
  "Element",
  "Event",
  "MouseEvent",
  "KeyboardEvent",
] as const) {
  Object.defineProperty(globalThis, key, {
    configurable: true,
    value: (window as unknown as Record<string, unknown>)[key],
  });
}
(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

const { act, createElement: h } = await import("react");
const { createRoot } = await import("react-dom/client");
const esbuild = createRequire(new URL("../../../../../package.json", import.meta.url))(
  "esbuild",
);

const fixtures: Record<string, string> = {
  "@dokod/ui-system/components/button": `
    import { forwardRef } from "react";
    export const Button = forwardRef(({ children, ...rest }, ref) => <button ref={ref} {...rest}>{children}</button>);
  `,
  "@dokod/ui-system/components/input": `
    import { forwardRef } from "react";
    export const Input = forwardRef((props, ref) => <input ref={ref} {...props} />);
  `,
  "@dokod/ui-system/icons": `
    export const ArrowUpIcon = () => null;
    export const ArrowUpRightIcon = () => null;
    export const CheckIcon = () => null;
    export const ChevronDownIcon = () => null;
    export const ChevronRightIcon = () => null;
    export const TaskIcon = () => null;
  `,
  "@dokod/ui-system/icons/system-icons": `
    export const CloseIcon = () => null;
    export const InboxLinedIcon = () => null;
    export const MinusIcon = () => null;
    export const RecentLinedIcon = () => null;
    export const RefreshIcon = () => null;
    export const ReplyIcon = () => null;
    export const SendLinedIcon = () => null;
    export const CheckIcon = () => null;
    export const CopyIcon = () => null;
    export const WarningLinedIcon = () => null;
  `,
  "@dokod/ui-system/utils": `
    export const cn = (...parts) => parts.filter(Boolean).join(" ");
    export const isImeKeyboardEvent = (event) => Boolean(event?.isComposing || event?.nativeEvent?.isComposing || event?.keyCode === 229);
    export const preventImeSubmit = (event) => {
      if (event.key === "Enter" && isImeKeyboardEvent(event)) event.preventDefault();
    };
  `,
  "./MessageActionTooltip": `export const MessageActionTooltip = ({ children }) => children; export const messageCopyFeedback = () => ({});`,
  "../useCopyFeedback": `export const useCopyFeedback = () => ({ copied: false, copy() {} });`,
  "@dokod/ui-system/components/copy-feedback": `export const CopyStateIcon = () => null;`,
  "../../../shared/channelPresentation": `
    export const channelPresentation = () => null;
  `,
  "../../../shared/chat/ChatMarkdown": `
    export const AgentMessageMarkdown = ({ content }) => <span>{content}</span>;
  `,
  "../../../i18n": `
    import { zhCNCommon as common } from "../../../i18n/locales/zh-CN.common";
    const dicts = { common };
    function lookup(key) {
      return key.split(".").reduce((acc, part) => (acc && typeof acc === "object" ? acc[part] : undefined), dicts) ?? key;
    }
    export function useDokodI18n() {
      return { t: (key) => String(lookup(key)), locale: "zh-CN" };
    }
    export const formatLocaleDateTime = String;
  `,
};

fixtures["./useCopyFeedback"] = fixtures["../useCopyFeedback"];
fixtures["../i18n"] = fixtures["../../../i18n"];
fixtures["../../i18n"] = fixtures["../../../i18n"];
fixtures["./ChatMarkdown"] = fixtures["../../../shared/chat/ChatMarkdown"];

const result = await esbuild.build({
  stdin: {
    contents: `export { HandoffQuestionView } from "./Handoffs";`,
    resolveDir: fileURLToPath(new URL(".", import.meta.url)),
  },
  write: false,
  bundle: true,
  platform: "node",
  format: "esm",
  jsx: "automatic",
  external: ["react", "react-dom"],
  loader: { ".css": "empty" },
  plugins: [
    {
      name: "fixtures",
      setup(build: {
        onResolve: (
          opts: { filter: RegExp },
          cb: (args: { path: string }) => { path: string; namespace: string } | null,
        ) => void;
        onLoad: (
          opts: { filter: RegExp; namespace: string },
          cb: (args: { path: string }) => { contents: string; loader: string; resolveDir: string },
        ) => void;
      }) {
        build.onResolve({ filter: /.*/ }, ({ path }) =>
          Object.hasOwn(fixtures, path) ? { path, namespace: "fixture" } : null,
        );
        build.onLoad({ filter: /.*/, namespace: "fixture" }, ({ path }) => ({
          contents: fixtures[path],
          loader: "jsx",
          resolveDir: fileURLToPath(new URL(".", import.meta.url)),
        }));
      },
    },
  ],
});

const entry = new URL("./test-handoffs-view.mjs", import.meta.url).href;
const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === entry) return { url: entry, shortCircuit: true };
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url === entry) {
      return {
        format: "module",
        source: result.outputFiles[0].text,
        shortCircuit: true,
      };
    }
    return nextLoad(url, context);
  },
});

const { HandoffQuestionView } = (await import(entry)) as typeof import("./Handoffs");

function setInputValue(input: HTMLInputElement, value: string): void {
  const descriptor = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value");
  descriptor?.set?.call(input, value);
  input.dispatchEvent(new window.Event("input", { bubbles: true }));
}

describe("HandoffQuestionView Comma-style expandable custom reply", () => {
  after(() => {
    hooks.deregister();
    dom.window.close();
  });

  it("collapses custom input into an 'Other' option row when preset options exist and expands/collapses on demand", async () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    const selected: string[] = [];
    const submitted: string[] = [];

    await act(async () => {
      root.render(
        h(HandoffQuestionView, {
          attachmentId: "q-1",
          source: "web",
          question: {
            kind: "owner_decision",
            pending: true,
            prompt: "准备发布 v2.4，按哪种方式上线？",
            options: [
              { id: "staging", label: "先发 Staging，再推生产" },
              { id: "prod", label: "直接发布生产" },
            ],
          },
          onSelect: (id) => selected.push(id),
          onSubmitAnswer: (text) => submitted.push(text),
          onDismiss: () => undefined,
        }),
      );
    });

    assert.equal(container.querySelector("input"), null, "no inline input shown while options are collapsed");
    const otherButton = container.querySelector<HTMLButtonElement>(".dokod-question-card__option--other");
    assert.ok(otherButton, "renders 'Other' option row");
    assert.ok(otherButton.textContent?.includes("自定义"));

    // Expand custom input.
    await act(async () => {
      otherButton.click();
    });
    const input = container.querySelector<HTMLInputElement>("input");
    assert.ok(input, "expands inline input when 'Other' is clicked");
    assert.equal(container.querySelector(".dokod-question-card__option--other"), null);

    // Escape during IME composition must not collapse the inline input.
    await act(async () => {
      const imeEscape = new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
      Object.defineProperty(imeEscape, "isComposing", { value: true });
      input.dispatchEvent(imeEscape);
    });
    assert.ok(container.querySelector("input"), "IME Escape keeps custom input open");

    // Non-IME Escape collapses back to the 'Other' option row.
    await act(async () => {
      input.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    assert.equal(container.querySelector("input"), null, "non-IME Escape collapses custom input");
    assert.ok(container.querySelector(".dokod-question-card__option--other"));

    // Re-open, type, and submit.
    await act(async () => {
      container.querySelector<HTMLButtonElement>(".dokod-question-card__option--other")?.click();
    });
    const reopened = container.querySelector<HTMLInputElement>("input")!;
    await act(async () => {
      setInputValue(reopened, "  先灰度 10%  ");
    });
    const form = container.querySelector<HTMLFormElement>(".dokod-question-card__custom-form")!;
    await act(async () => {
      form.dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true }));
    });

    assert.deepEqual(submitted, ["先灰度 10%"]);
    assert.deepEqual(selected, []);
    assert.equal(container.querySelector("input"), null, "collapses after submitting custom reply");

    await act(async () => {
      root.unmount();
    });
    container.remove();
  });

  it("renders a single lightweight pill input directly for open-ended questions without options", async () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    const submitted: string[] = [];

    await act(async () => {
      root.render(
        h(HandoffQuestionView, {
          attachmentId: "q-2",
          source: "web",
          question: {
            kind: "owner_decision",
            pending: true,
            prompt: "准备发布 v2.4，优先发哪个区域？",
            options: [],
          },
          onSubmitAnswer: (text) => submitted.push(text),
          onDismiss: () => undefined,
        }),
      );
    });

    assert.equal(container.querySelector(".dokod-question-card__option--other"), null);
    assert.equal(container.querySelector(".dokod-question-card__cancel"), null);
    const input = container.querySelector<HTMLInputElement>("input");
    assert.ok(input, "shows lightweight inline input directly for open-ended question");
    assert.ok(container.querySelector(".dokod-question-card__send-arrow"), "shows compact arrow submit button");

    await act(async () => {
      setInputValue(input, "美西优先");
    });
    const form = container.querySelector<HTMLFormElement>(".dokod-question-card__custom-form")!;
    await act(async () => {
      form.dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true }));
    });
    assert.deepEqual(submitted, ["美西优先"]);

    await act(async () => {
      root.unmount();
    });
    container.remove();
  });

  it("leads with the structured question, marks the recommendation without picking it, and folds details", async () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    const selected: string[] = [];
    await act(async () => {
      root.render(
        h(HandoffQuestionView, {
          source: "web",
          taskTitle: "同步远程 main",
          question: {
            kind: "owner_decision",
            pending: true,
            title: "点「跟进」后，先填还是直接发？",
            background: "当前分支的**实现**与定稿相反。",
            details: "| 做法 | 结果 |\n| --- | --- |\n| A | B |",
            prompt: "点「跟进」后，先填还是直接发？\n\n当前分支的**实现**与定稿相反。\n\n| 做法 | 结果 |\n| --- | --- |\n| A | B |",
            options: [
              { id: "fill", label: "先填进输入框", description: ">= 100 元才收费", recommended: true },
              { id: "send", label: "直接发出" },
            ],
          },
          onSelect: (id) => selected.push(id),
        }),
      );
    });

    assert.equal(container.querySelector(".dokod-question-card__title")?.textContent, "点「跟进」后，先填还是直接发？");
    const text = container.textContent ?? "";
    assert.ok(text.includes("待你拍板") && text.includes("同步远程 main") && text.includes("当前分支的**实现**与定稿相反。"));

    const toggle = container.querySelector<HTMLButtonElement>("button[aria-expanded]");
    assert.ok(toggle);
    assert.equal(toggle.getAttribute("aria-expanded"), "false");
    await act(async () => toggle.click());
    assert.equal(toggle.getAttribute("aria-expanded"), "true");
    assert.ok(container.textContent?.includes("| A | B |"));

    const recommended = container.querySelectorAll<HTMLButtonElement>('[data-recommended="true"]');
    assert.equal(recommended.length, 1);
    assert.ok(recommended[0].textContent?.includes("先填进输入框"));
    assert.equal(recommended[0].querySelector(".dokod-inline-card__option-badge")?.textContent?.trim(), "推荐");
    assert.equal(recommended[0].querySelector(".dokod-inline-card__option-desc")?.textContent?.trim(), ">= 100 元才收费");
    assert.equal(container.querySelector('[aria-pressed="true"], [aria-checked="true"], [data-selected="true"]'), null);
    assert.deepEqual(selected, []);
    await act(async () => recommended[0].click());
    assert.deepEqual(selected, ["fill"]);

    await act(async () => root.unmount());
    container.remove();
  });

  it("opens the free-text field when the locator asks for a typed answer, and reports the focus once", async () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    let handled = 0;
    const question = {
      kind: "owner_decision",
      pending: true,
      prompt: "选 A 还是 B？",
      options: [{ id: "a", label: "A" }, { id: "b", label: "B" }],
    };
    // Each frame gets its own act: updates made in one frame render before the next.
    const frames = async () => {
      for (let i = 0; i < 3; i += 1) {
        await act(() => new Promise<void>((resolve) => window.requestAnimationFrame(() => resolve())));
      }
    };
    const render = async (props: Record<string, unknown>) => {
      await act(async () => {
        root.render(
          h(HandoffQuestionView, {
            attachmentId: "q-1",
            source: "web",
            question,
            onSelect: () => undefined,
            onSubmitAnswer: () => undefined,
            onFocusHandled: () => { handled += 1; },
            ...props,
          }),
        );
      });
      await frames();
    };

    // The card may mount only after the locator switched conversations.
    await render({ focusSignal: 1, focusCustomAnswer: true });
    await render({});
    assert.equal(handled, 1);
    const input = container.querySelector<HTMLInputElement>("input");
    assert.ok(input, "the free-text field is open");
    assert.ok(document.activeElement === input, "the free-text field has focus");

    await act(async () => root.unmount());
    const second = createRoot(container);
    await act(async () => {
      second.render(h(HandoffQuestionView, {
        attachmentId: "q-1", source: "web", question,
        onSelect: () => undefined, onSubmitAnswer: () => undefined, focusSignal: 2,
      }));
    });
    await frames();
    assert.equal(container.querySelector("input"), null, "a plain locate keeps the options in view");
    assert.ok(document.activeElement === container.querySelector(".dokod-question-card__option"));

    await act(async () => second.unmount());
    container.remove();
  });

  it("shows a legacy question without structured title whole, with nothing folded", async () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    const prompt = "先填还是直接发？\n\n| 做法 | 代价 |\n| --- | --- |\n| A | B |\n\n我推荐 A。";
    await act(async () => {
      root.render(
        h(HandoffQuestionView, {
          source: "web",
          question: { kind: "owner_decision", pending: true, prompt, options: [{ id: "a", label: "A" }, { id: "b", label: "B" }] },
        }),
      );
    });
    assert.equal(container.querySelector(".dokod-question-card__title"), null);
    assert.ok(container.textContent?.includes(prompt));
    assert.equal(container.querySelector("button[aria-expanded]"), null);
    assert.equal(container.querySelector("[data-recommended]"), null);

    await act(async () => root.unmount());
    container.remove();
  });

  it("warms a task only after mouse dwell without opening it", async t => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    const calls: string[] = [];
    try {
      await act(async () => {
        root.render(h(HandoffQuestionView, {
          source: "web",
          taskTitle: "Task",
          question: { kind: "owner_decision", pending: true, prompt: "Continue?", options: [] },
          onPrefetchTask: async () => { calls.push("warm"); },
          onOpenTask: () => calls.push("open"),
        }));
      });
      const link = container.querySelector<HTMLButtonElement>(".dokod-related-task-card");
      assert.ok(link);
      const point = (type: string) => link.dispatchEvent(
        Object.assign(new window.MouseEvent(type, { bubbles: true }), { pointerType: "mouse" }),
      );
      t.mock.timers.enable({ apis: ["setTimeout"] });
      point("pointerover");
      t.mock.timers.tick(50);
      point("pointerout");
      t.mock.timers.tick(200);
      assert.deepEqual(calls, []);
      point("pointerover");
      t.mock.timers.tick(150);
      assert.deepEqual(calls, ["warm"]);
      link.click();
      assert.deepEqual(calls, ["warm", "open"]);
    } finally {
      await act(async () => root.unmount());
      container.remove();
    }
  });

  it("supports drag-protected selectable option rows, whole-card reply, task jump, and zero middle-dot separators in pending state", async () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    const selected: string[] = [];
    let replyCalls = 0;
    let taskCalls = 0;

    await act(async () => {
      root.render(
        h(HandoffQuestionView, {
          attachmentId: "question:rep-1",
          source: "web",
          taskTitle: "发布认证服务 v2.14",
          question: {
            kind: "owner_decision",
            pending: true,
            title: "是否先单独发布服务端 auth-service v2.14？",
            background: "预发 42/42 用例已通过。",
            prompt: "是否先单独发布服务端 auth-service v2.14？",
            options: [
              { id: "server-first", label: "先发服务端", description: "老版本 Web 走降级路径兼容", recommended: true },
              { id: "wait-web", label: "等 PR #814 一起发", description: "等待 CI 完成" },
            ],
          },
          onSelect: (id) => selected.push(id),
          onSubmitAnswer: () => undefined,
          quote: "是否先单独发布服务端？",
          onReply: () => { replyCalls += 1; },
          onOpenTask: () => { taskCalls += 1; },
        }),
      );
    });

    assert.ok(!(container.textContent ?? "").includes("·"), "must never render middle dot separator");

    // Quotable container wraps prompt, background, and selectable option rows.
    const quotable = container.querySelector<HTMLElement>('[data-agent-quote-selectable="true"]');
    assert.ok(quotable, "pending card must expose data-agent-quote-selectable container");
    assert.equal(quotable.dataset.agentQuoteSourceMessage, "question:rep-1");
    assert.equal(quotable.dataset.agentQuoteRole, "assistant");

    // Task jump link and whole-card reply button.
    const taskLink = container.querySelector<HTMLButtonElement>(".dokod-related-task-card");
    assert.ok(taskLink, "renders clickable task link when onOpenTask is provided");
    await act(async () => { taskLink.click(); });
    assert.equal(taskCalls, 1);

    const replyBtn = container.querySelector<HTMLButtonElement>(".dokod-card-reply-frame > footer button");
    assert.ok(replyBtn, "renders the Reply button");
    await act(async () => { replyBtn.click(); });
    assert.equal(replyCalls, 1);
    assert.deepEqual(selected, [], "clicking Reply must never select an option");

    // Option rows use div[role=button][data-agent-quote-option=true] and guard drag selection.
    const optionRow = container.querySelector<HTMLElement>('[data-agent-quote-option="true"]');
    assert.ok(optionRow, "option row must be div[role=button] with data-agent-quote-option='true'");
    assert.equal(optionRow.getAttribute("role"), "button");

    // Drag > 5px must not trigger onSelect.
    await act(async () => {
      optionRow.dispatchEvent(new window.MouseEvent("pointerdown", { clientX: 10, clientY: 10, bubbles: true }));
      optionRow.dispatchEvent(new window.MouseEvent("click", { clientX: 40, clientY: 10, detail: 1, bubbles: true }));
    });
    assert.deepEqual(selected, [], "dragging across option text must not trigger selection");

    // Active non-collapsed text selection must not trigger onSelect.
    const textNode = optionRow.querySelector(".dokod-inline-card__option-desc")?.firstChild;
    assert.ok(textNode);
    const sel = window.getSelection()!;
    const range = document.createRange();
    range.setStart(textNode, 0);
    range.setEnd(textNode, 4);
    sel.removeAllRanges();
    sel.addRange(range);
    await act(async () => {
      optionRow.dispatchEvent(new window.MouseEvent("pointerdown", { clientX: 10, clientY: 10, bubbles: true }));
      optionRow.dispatchEvent(new window.MouseEvent("click", { clientX: 10, clientY: 10, detail: 1, bubbles: true }));
    });
    assert.deepEqual(selected, [], "clicking while text selection is active must not trigger option");
    sel.removeAllRanges();

    // Clean click selects the option.
    await act(async () => {
      optionRow.dispatchEvent(new window.MouseEvent("pointerdown", { clientX: 12, clientY: 12, bubbles: true }));
      optionRow.dispatchEvent(new window.MouseEvent("click", { clientX: 12, clientY: 12, detail: 1, bubbles: true }));
    });
    assert.deepEqual(selected, ["server-first"]);

    // Keyboard Enter also selects the option.
    await act(async () => {
      optionRow.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    });
    assert.deepEqual(selected, ["server-first", "server-first"]);

    await act(async () => root.unmount());
    container.remove();
  });

  it("renders a compact expandable answered receipt with selectable read-only details, task jump, and whole-card reply", async () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    let replyCalls = 0;
    let taskCalls = 0;

    await act(async () => {
      root.render(
        h(HandoffQuestionView, {
          attachmentId: "question:rep-2",
          source: "web",
          taskTitle: "发布认证服务 v2.14",
          answer: "先发服务端",
          question: {
            kind: "owner_decision",
            pending: false,
            decisionState: "replied",
            title: "是否先单独发布服务端 auth-service v2.14？",
            background: "预发 42/42 用例已通过。",
            prompt: "是否先单独发布服务端 auth-service v2.14？",
            answerOptionId: "server-first",
            answerText: "先发服务端",
            options: [
              { id: "server-first", label: "先发服务端", description: "老版本 Web 走降级路径兼容", recommended: true },
              { id: "wait-web", label: "等 PR #814 一起发", description: "等待 CI 完成" },
            ],
          },
          quote: "是否先单独发布服务端？",
          onReply: () => { replyCalls += 1; },
          onOpenTask: () => { taskCalls += 1; },
        }),
      );
    });

    assert.ok(!(container.textContent ?? "").includes("·"), "receipt must not contain middle dot");
    const toggle = container.querySelector<HTMLButtonElement>(".dokod-interactive-card__toggle");
    assert.ok(toggle, "renders receipt expand toggle");
    assert.equal(toggle.getAttribute("aria-expanded"), "false");
    assert.equal(toggle.textContent, "是否先单独发布服务端 auth-service v2.14？ 先发服务端");
    assert.equal(
      container.querySelector('[data-agent-quote-selectable="true"]'),
      null,
      "content that is not expanded cannot be quoted",
    );

    // Clicking task link or Reply does not expand the receipt.
    const taskLink = container.querySelector<HTMLButtonElement>(".dokod-question-card__task-link");
    assert.ok(taskLink);
    await act(async () => { taskLink.click(); });
    assert.equal(taskCalls, 1);
    assert.equal(toggle.getAttribute("aria-expanded"), "false");

    const replyBtn = container.querySelector<HTMLButtonElement>(".dokod-card-reply-frame > footer button");
    assert.ok(replyBtn);
    await act(async () => { replyBtn.click(); });
    assert.equal(replyCalls, 1);
    assert.equal(toggle.getAttribute("aria-expanded"), "false");

    // Expand receipt -> details live outside the toggle button and are quote-selectable.
    await act(async () => { toggle.click(); });
    assert.equal(toggle.getAttribute("aria-expanded"), "true");
    const detail = container.querySelector<HTMLElement>("[data-agent-quote-source-message]");
    assert.ok(detail, "renders expanded read-only detail");
    assert.equal(toggle.contains(detail), false, "detail text must live outside toggle button for native text selection");
    assert.equal(detail.dataset.agentQuoteSelectable, "true");
    assert.equal(detail.dataset.agentQuoteSourceMessage, "question:rep-2");
    assert.equal(detail.dataset.agentQuoteRole, "assistant");

    // Text selected elsewhere blocks a pointer click, never the keyboard.
    const selection = window.getSelection()!;
    selection.selectAllChildren(detail);
    await act(async () => {
      toggle.dispatchEvent(new window.MouseEvent("click", { detail: 1, bubbles: true }));
    });
    assert.equal(toggle.getAttribute("aria-expanded"), "true");
    await act(async () => { toggle.click(); });
    assert.equal(toggle.getAttribute("aria-expanded"), "false");
    selection.removeAllRanges();
    await act(async () => { toggle.click(); });

    const pickedOptions = detail.querySelectorAll('[data-picked="true"]');
    assert.equal(pickedOptions.length, 1);
    assert.ok(pickedOptions[0]?.textContent?.includes("先发服务端"));

    // Narrow-pane fallback task link is present inside expanded detail footer.
    const detailTaskLink = container.querySelector<HTMLButtonElement>(".dokod-interactive-card__detail-meta .dokod-question-card__task-link");
    assert.ok(detailTaskLink, "expanded content exposes the task link for narrow panes");
    await act(async () => { detailTaskLink.click(); });
    assert.equal(taskCalls, 2);

    await act(async () => root.unmount());
    container.remove();
  });

  it("highlights preset options strictly by answerOptionId (including persisted server IDs) and keeps custom answers distinct", async () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    const duplicateQuestion = {
      kind: "owner_decision",
      pending: false,
      decisionState: "replied" as const,
      prompt: "选择发布环境",
      answerText: "发布",
      options: [
        { id: "staging", label: "发布", description: "仅预发环境" },
        { id: "prod", label: "发布", description: "直接生产环境" },
      ],
    };

    // 1. Persisted server question.answerOptionId="prod" (even after local answerOptionId prop clears)
    //    highlights ONLY the exact second option.
    await act(async () => {
      root.render(
        h(HandoffQuestionView, {
          attachmentId: "question:dup-1",
          source: "web",
          answer: "发布",
          question: { ...duplicateQuestion, answerOptionId: "prod" },
        }),
      );
    });
    await act(async () => {
      container.querySelector<HTMLButtonElement>(".dokod-interactive-card__toggle")?.click();
    });
    const pickedWithId = container.querySelectorAll('.dokod-question-receipt__option[data-picked="true"]');
    assert.equal(pickedWithId.length, 1);
    assert.ok(pickedWithId[0]?.textContent?.includes("直接生产环境"), "must highlight exact prod option, not staging");

    // 2. Custom answer with no answerOptionId whose text happens to equal a unique option label
    //    must NOT falsely highlight that preset option; it renders as a custom answer row.
    await act(async () => {
      root.render(
        h(HandoffQuestionView, {
          attachmentId: "question:custom-same-label",
          source: "web",
          answer: "先发服务端",
          question: {
            kind: "owner_decision",
            pending: false,
            decisionState: "replied" as const,
            prompt: "是否先发服务端？",
            answerText: "先发服务端",
            options: [
              { id: "server-first", label: "先发服务端", description: "老版本兼容" },
              { id: "wait-web", label: "等 Web 一起发", description: "等待 CI" },
            ],
          },
        }),
      );
    });
    await act(async () => {
      container.querySelector<HTMLButtonElement>(".dokod-interactive-card__toggle")?.click();
    });
    const pickedCustom = container.querySelectorAll('.dokod-question-receipt__option[data-picked="true"]');
    assert.equal(pickedCustom.length, 1);
    assert.ok(!pickedCustom[0]?.textContent?.includes("老版本兼容"), "must not falsely highlight preset option for custom answer");
    assert.ok(pickedCustom[0]?.querySelector(".dokod-question-receipt__custom-answer"), "renders explicit custom answer row");
    assert.equal(
      container.querySelector(".dokod-interactive-card__toggle")?.textContent,
      "是否先发服务端？ 先发服务端",
    );

    await act(async () => root.unmount());
    container.remove();
  });
});
