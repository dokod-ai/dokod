import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

// Match the version the planner actually read, even if a more recent run was
// a preview, or a previous notification failed after the upload succeeded.
export function changes(env, api) {
  const { PREVIOUS_VERSION: previous, GITHUB_SHA: head, GITHUB_RUN_ID: id } = env;
  if (!previous) return {};
  const runs = api("actions/workflows/desktop-build.yml/runs?branch=main&event=workflow_dispatch&status=completed&per_page=10");
  for (const run of runs.workflow_runs) {
    if (run.id >= Number(id)) continue;
    const { jobs } = api(`actions/runs/${run.id}/jobs`);
    if (!jobs.some(job => job.conclusion === "success" && job.steps?.some(step =>
      step.conclusion === "success" && step.name === `Desktop stable ${previous}`))) continue;
    const range = `${run.head_sha}...${head}`;
    const { commits, status } = api(`compare/${range}`);
    if (status === "ahead" || status === "identical") return { range, commits };
    break;
  }
  return { commits: api(`commits?sha=${head}&per_page=10`) };
}

export function card(env, { range, commits } = {}) {
  const success = env.PUBLISH_RESULT === "success";
  const repo = `https://github.com/${env.GITHUB_REPOSITORY}`;
  const text = content => ({ tag: "plain_text", content });
  const button = (label, url) => ({ tag: "button", text: text(label), url });
  const buttons = [button("查看流水线", `${repo}/actions/runs/${env.GITHUB_RUN_ID}`)];
  if (success) buttons.push(button("下载 macOS ARM64 DMG", env.DMG_URL));
  if (range) buttons.push(button("对比提交", `${repo}/compare/${range}`));
  const lines = [
    `Desktop ${env.DESKTOP_VERSION || "未确定"} · Computer ${env.COMPUTER_VERSION || "未确定"}`,
    `触发人 ${env.GITHUB_ACTOR} · 提交 ${env.GITHUB_SHA.slice(0, 7)}`,
  ];
  if (!success) lines.push("请先检查流水线和线上更新清单，确认发布进度后再重试。");
  if (commits) {
    lines.push("", range ? `相对 ${env.PREVIOUS_VERSION} 的提交节选` : "近期提交节选（未确认上次发布范围）");
    const titles = commits.filter(c => c.parents.length < 2).slice(-8);
    if (range) titles.reverse();
    for (const c of titles) lines.push(`· ${c.commit.message.split("\n")[0].slice(0, 120)}`);
    if (!titles.length) lines.push("无可列出的非合并提交");
  }
  return {
    msg_type: "interactive",
    card: {
      header: { template: success ? "green" : "red",
        title: text(`dokod Desktop（stable）发布${success ? "成功" : "未完成"}`) },
      elements: [{ tag: "div", text: text(lines.join("\n")) }, { tag: "action", actions: buttons }],
    },
  };
}

export async function send(webhook, payload, post = fetch) {
  if (!/^https:\/\/open\.feishu\.cn\/open-apis\/bot\/v2\/hook\/[\w-]+$/.test(webhook)) {
    throw new Error("Invalid Feishu webhook");
  }
  const response = await post(webhook, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload), signal: AbortSignal.timeout(30_000), redirect: "error",
  });
  if (!response.ok || (await response.json()).code !== 0) throw new Error("Feishu rejected the notification");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const env = process.env;
  const dry = process.argv.includes("--dry-run");
  if (!dry && !env.FEISHU_WEBHOOK_URL) {
    console.warn("::warning::DOKOD_RELEASE_FEISHU_WEBHOOK_URL is not configured. Skipping notification.");
  } else {
    let history;
    try {
      history = changes(env, path => JSON.parse(execFileSync("gh", ["api", `repos/${env.GITHUB_REPOSITORY}/${path}`],
        { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] })));
    } catch {
      console.warn("::warning::Could not read release history. Sending without a commit list.");
    }
    const payload = card(env, history);
    if (dry) console.log(JSON.stringify(payload, null, 2));
    else await send(env.FEISHU_WEBHOOK_URL, payload).catch(() => {
      console.error("::error::Desktop Feishu notification failed. Check the bot configuration.");
      process.exitCode = 1;
    });
  }
}
