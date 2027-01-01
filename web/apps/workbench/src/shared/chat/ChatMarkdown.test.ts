import assert from "node:assert/strict";
import { test } from "node:test";
import { build } from "esbuild";
import { JSDOM } from "jsdom";

// Every page is in one bundle, because each build takes in the whole chat renderer. A test still gets its own
// window, in which the bundle runs anew.
const PAGES = `
  import { createRoot } from "react-dom/client";
  import { flushSync } from "react-dom";
  import { AgentMessageMarkdown } from "./ChatMarkdown";
  import { MarkdownPullRequestContext } from "./MarkdownPullRequestContext";
  import { WorkspaceNameContext } from "./workspaceNameContext";
  window.pages = {
    pullRequestLinks() {
      window.opened = [];
      const bridge = { openPullRequest: (repository, number, tab, options) => {
        window.opened.push([number, Boolean(options.fromLink)]);
        return true;
      } };
      const link = (number) => <AgentMessageMarkdown content={"https://github.com/owner/repo/pull/" + number} />;
      flushSync(() => createRoot(document.querySelector("main")).render(
        <MarkdownPullRequestContext.Provider value={bridge}>
          {link(1)}
          <MarkdownPullRequestContext.Provider value={{ ...bridge, inConversation: true }}>{link(2)}</MarkdownPullRequestContext.Provider>
        </MarkdownPullRequestContext.Provider>
      ));
    },
    pullRequestLabels(content) {
      const root = createRoot(document.querySelector("main"));
      flushSync(() => root.render(<AgentMessageMarkdown content={content} />));
    },
    deliveredPage(content) {
      const root = createRoot(document.querySelector("main"));
      window.opened = [];
      flushSync(() => root.render(
        <WorkspaceNameContext.Provider value={(id) => "name of " + id}>
          <AgentMessageMarkdown content={content} onLinkClick={(href) => window.opened.push(href)} />
        </WorkspaceNameContext.Provider>
      ));
    },
    inlineChoices(content) {
      const root = createRoot(document.querySelector("main"));
      window.selected = [];
      flushSync(() => root.render(
        <AgentMessageMarkdown
          content={content}
          extractChoices
          onSelectChoice={(choice) => window.selected.push(choice)}
        />
      ));
    },
    splitChoices(content) {
      const root = createRoot(document.querySelector("main"));
      window.__unmount = () => root.unmount();
      window.selected = [];
      window.edited = [];
      flushSync(() => root.render(
        <AgentMessageMarkdown
          content={content}
          extractChoices
          onSelectChoice={(choice) => window.selected.push(choice)}
          onEditChoice={(choice) => window.edited.push(choice)}
        />
      ));
    },
    codeBlock(content) {
      const root = createRoot(document.querySelector("main"));
      window.__unmount = () => root.unmount();
      flushSync(() => root.render(<AgentMessageMarkdown content={content} />));
    },
  };
`;

let bundle: Promise<string> | undefined;

async function bundlePages() {
  const { outputFiles } = await build({
    stdin: {
      resolveDir: import.meta.dirname,
      loader: "tsx",
      contents: PAGES,
    },
    outfile: "page.js",
    write: false,
    bundle: true,
    jsx: "automatic",
    minify: true,
    define: {
      "import.meta.env.BASE_URL": '"/"',
      "process.env.NODE_ENV": '"production"',
      "import.meta.env.DEV": "false",
      "import.meta.env.PROD": "true",
    },
    loader: { ".svg": "dataurl", ".woff2": "dataurl" },
    logLevel: "error",
  });
  return outputFiles.find((file) => file.path.endsWith("/page.js"))!.text;
}

async function showPage(dom: JSDOM, name: string, content?: string) {
  dom.window.eval(await (bundle ??= bundlePages()));
  dom.window.eval(`window.pages.${name}(${JSON.stringify(content)})`);
}

test("a pull request link says it was opened from a conversation only inside one", async (t) => {
  const dom = new JSDOM("<main></main>", { runScripts: "outside-only" });
  t.after(() => dom.window.close());
  Object.assign(dom.window, { TextDecoder, TextEncoder });
  await showPage(dom, "pullRequestLinks");

  for (const link of dom.window.document.querySelectorAll<HTMLElement>("a.chat-gh-pr-card__body")) link.click();
  assert.equal(JSON.stringify(dom.window.eval("window.opened")), "[[1,false],[2,true]]");
});

test("GitHub PR capsules use the repository and number for URL labels and preserve custom text", async (t) => {
  const url = "https://github.com/pingdotgg/t3code/pull/64621";
  const cases = [
    [url, url, "pingdotgg/t3code #64621"],
    [`[](${url})`, url, "pingdotgg/t3code #64621"],
    [`[${url}](${url})`, url, "pingdotgg/t3code #64621"],
    [`[github.com/pingdotgg/t3code/pull/64621/](${url})`, url, "pingdotgg/t3code #64621"],
    [`[T3 #64621](${url})`, url, "T3 #64621"],
    ["[PR #123](https://github.com/owner/repo/pull/123)", "https://github.com/owner/repo/pull/123", "PR #123"],
    ["[Ready PR #123](https://github.com/owner/repo/pull/123)", "https://github.com/owner/repo/pull/123", "Ready PR #123"],
    [`[修复登录崩溃](${url})`, url, "修复登录崩溃"],
    [`[feat: 修复登录 (#64621)](${url})`, url, "feat: 修复登录 (#64621)"],
    [`[github.com/pingdotgg/t3code/pull/64622](${url})`, url, "github.com/pingdotgg/t3code/pull/64622"],
  ] as const;
  const content = cases.map(([markdown]) => markdown).join("\n\n");
  const dom = new JSDOM("<main></main>", { runScripts: "outside-only" });
  t.after(() => dom.window.close());
  Object.assign(dom.window, { TextDecoder, TextEncoder });
  await showPage(dom, "pullRequestLabels", content);

  const links = dom.window.document.querySelectorAll("[data-gh-pr-card] a.chat-gh-pr-card__body");
  assert.deepEqual(
    Array.from(links, (link) => {
      const customLabel = link.querySelector(".chat-gh-pr-card__label")?.textContent;
      const text = customLabel ?? [
        link.querySelector(".chat-gh-pr-card__repo")?.textContent,
        link.querySelector(".chat-gh-pr-card__num")?.textContent,
      ].filter(Boolean).join(" ");
      return { href: link.getAttribute("href"), text };
    }),
    cases.map(([, href, text]) => ({ href, text })),
  );
});

test("a page that the Agent delivers is a card that names it and its Workspace, and opens the link", async (t) => {
  const link = (page: string) =>
    `https://dokod.test/browser/live?context=c1&tab=t1#${new URLSearchParams({ domains: "*.live.test", page, proxy: "p1", workspace: "w1" })}`;
  const delivered = link("https://app.live.test/orders");
  const content = `[Orders](${delivered})\n\n[Other](${link("https://elsewhere.test/")})`;
  const dom = new JSDOM("<main></main>", { runScripts: "outside-only", url: "https://dokod.test/" });
  t.after(() => dom.window.close());
  Object.assign(dom.window, { TextDecoder, TextEncoder });
  await showPage(dom, "deliveredPage", content);

  const cards = dom.window.document.querySelectorAll("[data-delivered-page-card]");
  assert.equal(cards.length, 1, "an address outside the domains gets no card");
  const title = cards[0]!.querySelector(".chat-web-preview-card__title")?.textContent;
  const metaTexts = Array.from(cards[0]!.querySelectorAll(".chat-web-preview-card__meta"), (part) => part.textContent);
  assert.equal(title, "Orders");
  assert.ok(metaTexts.includes("https://app.live.test/orders"));
  cards[0]!.querySelector("button")!.click();
  assert.deepEqual([...(dom.window as unknown as { opened: string[] }).opened], [delivered]);
});

test("AgentMessageMarkdown extracts inline choices and forwards the clicked choice label", async (t) => {
  const content = [
    "请选择下一步：",
    "",
    "```choices",
    '{"label":"只展开有问题的","quote":"请选择下一步："}',
    '{"label":"保持全列"}',
    "```",
  ].join("\n");
  const dom = new JSDOM("<main></main>", { runScripts: "outside-only", url: "https://dokod.test/" });
  t.after(() => dom.window.close());
  Object.assign(dom.window, { TextDecoder, TextEncoder });
  await showPage(dom, "inlineChoices", content);

  const buttons = Array.from(dom.window.document.querySelectorAll<HTMLButtonElement>(".chat-inline-choices__option"));
  assert.deepEqual(buttons.map((b) => b.textContent?.trim()), ["只展开有问题的", "保持全列"]);
  buttons[0]!.click();
  assert.deepEqual([...(dom.window as unknown as { selected: string[] }).selected], ["只展开有问题的"]);
});

test("AgentMessageMarkdown renders split choices with sibling send-label and edit-icon buttons without dismissing on edit", async (t) => {
  const content = [
    "请选择下一步：",
    "",
    "```choices",
    '{"label":"只展开有问题的","quote":"请选择下一步："}',
    '{"label":"保持全列"}',
    "```",
  ].join("\n");
  const dom = new JSDOM("<main></main>", { runScripts: "outside-only", url: "https://dokod.test/" });
  t.after(() => {
    (dom.window as unknown as { __unmount?: () => void }).__unmount?.();
    dom.window.close();
  });
  Object.assign(dom.window, { TextDecoder, TextEncoder });
  await showPage(dom, "splitChoices", content);

  const options = Array.from(dom.window.document.querySelectorAll<HTMLElement>('.chat-inline-choices__option[data-split="true"]'));
  assert.equal(options.length, 2);
  for (const option of options) {
    assert.equal(option.tagName, "DIV", "split choice wrapper must not be a button to avoid nested buttons");
    const children = Array.from(option.children);
    assert.equal(children.length, 2);
    assert.equal(children[0]!.tagName, "BUTTON");
    assert.equal(children[1]!.tagName, "BUTTON");
    assert.ok(children[0]!.classList.contains("chat-inline-choices__send"), "left large button is send zone");
    assert.ok(children[1]!.classList.contains("chat-inline-choices__edit"), "right icon button is edit zone");
    assert.ok(children[0]!.textContent?.trim(), "send zone carries the visible choice label");
    assert.equal(children[1]!.textContent?.trim(), "", "edit zone renders icon only");
    assert.ok(children[0]!.getAttribute("aria-label"), "send zone has aria-label");
    assert.equal(children[0]!.getAttribute("title"), null, "sending has no native tooltip");
    assert.ok(children[1]!.getAttribute("aria-label"), "edit zone has aria-label");
    assert.equal(children[1]!.getAttribute("title"), null, "editing uses the product tooltip only");
  }

  const wrap = dom.window.document.querySelector<HTMLElement>(".chat-inline-choices-wrap");
  assert.ok(wrap);

  // Clicking the right edit icon zone populates composer without dismissing the choices group.
  options[0]!.querySelector<HTMLButtonElement>(".chat-inline-choices__edit")!.click();
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual([...(dom.window as unknown as { edited: string[] }).edited], ["只展开有问题的"]);
  assert.deepEqual([...(dom.window as unknown as { selected: string[] }).selected], []);
  assert.equal(wrap.getAttribute("data-exiting"), null, "choices stay open when populating composer");

  // Clicking the left label zone sends directly and starts exit animation.
  options[1]!.querySelector<HTMLButtonElement>(".chat-inline-choices__send")!.click();
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual([...(dom.window as unknown as { selected: string[] }).selected], ["保持全列"]);
  assert.equal(wrap.getAttribute("data-exiting"), "true");
  assert.equal(options[1]!.getAttribute("data-picked"), "true");
});

test("CodeBlock renders an icon-only copy button with aria-label and updates it after copy", async (t) => {
  const snippet = "const answer = 42;";
  const content = ["```ts", snippet, "```"].join("\n");
  const dom = new JSDOM("<main></main>", { runScripts: "outside-only", url: "https://dokod.test/" });
  t.after(() => {
    (dom.window as unknown as { __unmount?: () => void }).__unmount?.();
    dom.window.close();
  });
  const copiedValues: string[] = [];
  Object.assign(dom.window, {
    TextDecoder,
    TextEncoder,
    ResizeObserver: class ResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
    requestAnimationFrame: (cb: FrameRequestCallback) => setTimeout(() => cb(0), 0),
    cancelAnimationFrame: (id: number) => clearTimeout(id),
  });
  Object.defineProperty(dom.window.navigator, "clipboard", {
    configurable: true,
    value: {
      writeText: async (value: string) => {
        copiedValues.push(value);
      },
    },
  });
  await showPage(dom, "codeBlock", content);

  const copyButton = dom.window.document.querySelector<HTMLButtonElement>('[data-testid="markdown-code-copy"]');
  assert.ok(copyButton, "code block renders a copy button");
  assert.equal(copyButton.textContent?.trim(), "", "copy button renders icon only without visible text");
  const idleLabel = copyButton.getAttribute("aria-label");
  assert.ok(idleLabel && idleLabel.length > 0, "copy button carries an accessible label");

  copyButton.click();
  await new Promise((resolve) => setTimeout(resolve, 20));

  assert.deepEqual(copiedValues, [`${snippet}\n`]);
  const copiedLabel = copyButton.getAttribute("aria-label");
  assert.ok(copiedLabel && copiedLabel.length > 0 && copiedLabel !== idleLabel, "aria-label updates after copying");
});
