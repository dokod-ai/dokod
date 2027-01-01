import assert from "node:assert/strict";
import { test } from "node:test";

import { AppLinkGate, decideAppLink, type AppLinkPrompt } from "./app-links.ts";

const chat = "lark://applink.feishu.cn/client/chat/open?openChatId=oc_1";
const page = "https://applink.feishu.cn/client/chat/open?openChatId=oc_1";

function setup(options: { answer?: boolean; mayAsk?: boolean; appName?: string } = {}) {
  const prompts: AppLinkPrompt[] = [];
  const opened: string[] = [];
  const gate = new AppLinkGate(
    {
      mayAsk: () => options.mayAsk ?? true,
      confirm: async (prompt) => {
        prompts.push(prompt);
        return options.answer ?? true;
      },
    },
    {
      appNameFor: () => options.appName ?? "Feishu.app",
      open: async (url) => {
        opened.push(url);
      },
    },
  );
  return { gate, prompts, opened };
}

test("app links are asked about, risky schemes and web links are refused", () => {
  for (const url of [chat, "slack://open", "zoommtg://zoom.us/join", "mailto:a@b.c"]) {
    assert.equal(decideAppLink(url), "ask", url);
  }
  for (const url of ["file:///etc/passwd", "smb://host/x", "javascript:alert(1)", "data:text/html,x", page, "nonsense"]) {
    assert.equal(decideAppLink(url), "refuse", url);
  }
  assert.equal(decideAppLink("dokod://open"), "open");
});

test("agreeing opens the link, naming the app and the asking site", async () => {
  const { gate, prompts, opened } = setup();
  await gate.request(chat, page);
  assert.deepEqual(prompts, [{ appName: "Feishu", requester: "applink.feishu.cn" }]);
  assert.deepEqual(opened, [chat]);
});

test("declining opens nothing", async () => {
  const { gate, prompts, opened } = setup({ answer: false });
  await gate.request(chat, page);
  assert.equal(prompts.length, 1);
  assert.deepEqual(opened, []);
});

test("a tab that may not ask, or a link no app claims, stays silent", async () => {
  for (const options of [{ mayAsk: false }, { appName: "" }]) {
    const { gate, prompts, opened } = setup(options);
    await gate.request(chat, page);
    assert.deepEqual([prompts, opened], [[], []]);
  }
});

test("a page asks once until the person acts again", async () => {
  const { gate, prompts } = setup({ answer: false });
  await gate.request(chat, page);
  await gate.request(chat, page);
  assert.equal(prompts.length, 1);
  gate.renew();
  await gate.request(chat, page);
  assert.equal(prompts.length, 2);
});

test("requests do not stack while a question is open", async () => {
  let answer: (agreed: boolean) => void = () => {};
  let asked = 0;
  const opened: string[] = [];
  const gate = new AppLinkGate(
    {
      mayAsk: () => true,
      confirm: () => {
        asked += 1;
        return new Promise<boolean>((resolve) => {
          answer = resolve;
        });
      },
    },
    { appNameFor: () => "Lark", open: async (url) => void opened.push(url) },
  );
  const first = gate.request(chat, page);
  gate.renew();
  await gate.request("slack://open", page);
  assert.equal(asked, 1);
  answer(true);
  await first;
  assert.deepEqual(opened, [chat]);
});
