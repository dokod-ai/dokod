#!/usr/bin/env python3
"""Minimal Feishu release notification card for dokod Web Cloudflare deploys.

Builds a summary card from GitHub Actions facts and posts it to the configured
Feishu custom bot webhook. Use --dry-run to write local JSON evidence only.
"""
from __future__ import annotations

import argparse
from datetime import datetime, timedelta, timezone
import json
import os
from pathlib import Path
import re
import sys
from urllib.error import HTTPError
from urllib.parse import urlencode, urlsplit
from urllib.request import Request, urlopen

SHA_RE = re.compile(r"^[0-9a-f]{40}$")
REPO_RE = re.compile(r"^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$")
MARKER_RE = re.compile(r"^Web deployed source \((?P<variant>[^)]+)\): (?P<sha>[0-9a-f]{40})$")
WORKFLOW_FILE = "dokod-web-cloudflare.yml"
WEBHOOK_HOST = "open.feishu.cn"
WEBHOOK_PATH_PREFIX = "/open-apis/bot/v2/hook/"
KEYWORD = "发布"
MAX_RUNS = 30


def request_json(url: str, token: str = "", payload: dict | None = None):
    headers = {"Accept": "application/json", "User-Agent": "dokod-web-release-notify"}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    data = None
    if payload is not None:
        headers["Content-Type"] = "application/json"
        data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    req = Request(url, headers=headers, data=data)
    try:
        with urlopen(req, timeout=30) as resp:
            return json.load(resp)
    except HTTPError as err:
        err.close()
        raise RuntimeError(f"HTTP request failed ({type(err).__name__})") from None
    except Exception as err:
        # Never embed URLs in exception messages because webhook URLs are credentials.
        raise RuntimeError(f"HTTP/JSON request failed ({type(err).__name__})") from None


class GitHubClient:
    def __init__(self, repository: str, token: str) -> None:
        self.repository = repository
        self.token = token

    def __call__(self, endpoint: str):
        return request_json(f"https://api.github.com/repos/{self.repository}/{endpoint}", self.token)


def parse_marker(step_name: str) -> tuple[str, str] | None:
    match = MARKER_RE.match(step_name or "")
    if not match:
        return None
    return match.group("variant"), match.group("sha")


def list_run_jobs(github: GitHubClient, run: dict) -> list[dict]:
    jobs: list[dict] = []
    for page in range(1, 21):
        body = github(
            f"actions/runs/{run['id']}/attempts/{run['run_attempt']}/jobs?per_page=100&page={page}"
        )
        batch = body.get("jobs", [])
        jobs.extend(batch)
        if len(jobs) >= body.get("total_count", len(jobs)):
            return jobs
        if not batch:
            raise RuntimeError("Incomplete release job evidence")
    raise RuntimeError("Release job evidence exceeded page limit")


def find_previous_sources(github: GitHubClient, variant: str, current_run_id: str) -> list[str]:
    query = urlencode(
        {
            "branch": "main",
            "event": "workflow_dispatch",
            "status": "completed",
            "per_page": MAX_RUNS,
        }
    )
    runs = github(f"actions/workflows/{WORKFLOW_FILE}/runs?{query}").get("workflow_runs", [])
    expected_path = f".github/workflows/{WORKFLOW_FILE}"
    sources: list[str] = []
    for run in runs:
        if int(run["id"]) >= int(current_run_id):
            continue
        if (
            run.get("path") != expected_path
            or run.get("head_branch") != "main"
            or run.get("event") != "workflow_dispatch"
            or run.get("head_repository", {}).get("full_name") != github.repository
        ):
            continue
        markers = []
        for job in list_run_jobs(github, run):
            if job.get("conclusion") != "success":
                continue
            for step in job.get("steps", []):
                if step.get("conclusion") != "success":
                    continue
                parsed = parse_marker(step.get("name", ""))
                if parsed and parsed[0] == variant:
                    markers.append(parsed[1])
        if len(markers) == 1 and markers[0] not in sources:
            sources.append(markers[0])
    return sources


def commit_facts(entries: list[dict]) -> list[dict]:
    return [
        {
            "sha": entry["sha"],
            "subject": entry["commit"]["message"].splitlines()[0][:500],
            "isMerge": len(entry.get("parents", [])) > 1,
        }
        for entry in entries
    ]


def collect_changes(github: GitHubClient, variant: str, head_sha: str, run_id: str) -> dict:
    notes: list[str] = []
    try:
        sources = find_previous_sources(github, variant, run_id)
    except Exception:
        sources = []
        notes.append("读取上次发布记录失败")

    for source in sources:
        try:
            result = github(f"compare/{source}...{head_sha}?per_page=100")
        except Exception:
            notes.append(f"与上次发布（{source[:7]}）的对比读取失败")
            continue
        if result.get("status") not in ("ahead", "identical"):
            notes.append(f"上次发布（{source[:7]}）不在本次源码的历史中")
            continue
        commits = commit_facts(result.get("commits", []))
        count = result.get("total_commits", len(commits))
        return {
            "baseSha": source,
            "commitCount": count,
            "commits": commits,
            "commitSource": "compare",
            "truncated": len(commits) < count,
            "rangeNote": "；".join(notes),
        }

    notes.append("未找到可对比的上次发布，下面只列最近 20 个提交，不代表本次完整改动")
    try:
        commits = commit_facts(github(f"commits?sha={head_sha}&per_page=20"))
    except Exception:
        commits = []
        notes.append("提交列表读取失败，请查看流水线")
    return {
        "baseSha": "",
        "commitCount": None,
        "commits": commits,
        "commitSource": "recent",
        "truncated": False,
        "rangeNote": "；".join(notes),
    }


def build_summary(env: dict[str, str], github: GitHubClient) -> dict:
    status = env.get("RELEASE_STATUS", "")
    if status not in ("success", "failure"):
        raise ValueError("RELEASE_STATUS must be success or failure")
    variant = env.get("RELEASE_VARIANT", "").strip()
    if not variant:
        raise ValueError("RELEASE_VARIANT is required")
    head = env.get("RELEASE_SHA", "")
    if not SHA_RE.fullmatch(head):
        if status == "success":
            raise ValueError("A successful release requires an exact source SHA")
        head = ""
    repository = env.get("GITHUB_REPOSITORY", "")
    if not REPO_RE.fullmatch(repository):
        raise ValueError("Invalid GITHUB_REPOSITORY")
    run_id = env.get("GITHUB_RUN_ID", "")
    if not run_id.isdigit():
        raise ValueError("Invalid GITHUB_RUN_ID")

    if head:
        changes = collect_changes(github, variant, head, run_id)
    else:
        changes = {
            "baseSha": "",
            "commitCount": None,
            "commits": [],
            "commitSource": "unavailable",
            "truncated": False,
            "rangeNote": "发布源码未确定，未查询变更范围",
        }
    highlights = list(
        dict.fromkeys(entry["subject"] for entry in changes["commits"] if not entry["isMerge"])
    )[:6]
    return {
        "target": "web",
        "variant": variant,
        "status": status,
        "repository": repository,
        "headSha": head,
        "runUrl": f"https://github.com/{repository}/actions/runs/{run_id}",
        "branch": env.get("GITHUB_REF_NAME", ""),
        "actor": env.get("RELEASE_ACTOR")
        or env.get("GITHUB_TRIGGERING_ACTOR")
        or env.get("GITHUB_ACTOR", ""),
        "highlights": highlights,
        **changes,
    }


def build_card(summary: dict, now: datetime | None = None) -> dict:
    success = summary["status"] == "success"
    variant = summary["variant"]
    head = summary["headSha"]
    base = summary["baseSha"]
    title = f"dokod Web（{variant}）发布{'成功' if success else '未完成'}"
    if KEYWORD not in title:
        raise ValueError("Card title must contain the Feishu bot keyword")

    def commit_link(sha: str) -> str:
        return f"[{sha[:7]}](https://github.com/{summary['repository']}/commit/{sha})"

    if success:
        intro = f"**dokod Web 已发布到 {variant}**，commit {commit_link(head)}。"
    else:
        intro = (
            f"**dokod Web（{variant}） 本次发布未完成**，线上可能已部分更新。"
            "请先查看流水线并核实实际状态，确认后再重试。"
        )

    if base:
        range_line = f"**变更范围**：{commit_link(base)} → {commit_link(head)}，共 {summary['commitCount']} 个提交"
        if summary["truncated"]:
            range_line += "（下面只列出了部分）"
    elif head and success:
        range_line = ""
    elif head:
        range_line = f"**发布源码**：commit {commit_link(head)}"
    else:
        range_line = "**发布源码**：未能确定"

    if summary["rangeNote"] and head:
        range_line = f"{range_line}\n{summary['rangeNote']}".strip()

    timestamp = (now or datetime.now(timezone.utc)).astimezone(timezone(timedelta(hours=8)))
    fields = [
        ("部署状态", "成功" if success else "失败 / 取消 / 未完成"),
        ("工作流执行分支", summary["branch"] or "未知"),
        ("触发人", summary["actor"] or "未知"),
        ("通知时间", timestamp.strftime("%Y-%m-%d %H:%M:%S 北京时间")),
    ]
    actions = [
        {
            "tag": "button",
            "text": {"tag": "plain_text", "content": "查看流水线"},
            "type": "primary",
            "url": summary["runUrl"],
        }
    ]
    if base:
        actions.append(
            {
                "tag": "button",
                "text": {"tag": "plain_text", "content": "查看变更对比"},
                "url": f"https://github.com/{summary['repository']}/compare/{base}...{head}",
            }
        )

    details = "\n".join(f"- {item}" for item in summary["highlights"]) or "没有可列出的提交，请查看流水线。"
    elements = [
        {"tag": "div", "text": {"tag": "lark_md", "content": intro}},
        {"tag": "div", "text": {"tag": "lark_md", "content": range_line}},
        {"tag": "hr"},
        {"tag": "div", "text": {"tag": "lark_md", "content": f"**本次包含的提交**\n{details}"}},
        {
            "tag": "div",
            "fields": [
                {
                    "is_short": True,
                    "text": {"tag": "lark_md", "content": f"**{label}**\n{value}"},
                }
                for label, value in fields
            ],
        },
        {"tag": "action", "actions": actions},
    ]
    return {
        "msg_type": "interactive",
        "card": {
            "config": {"wide_screen_mode": True},
            "header": {
                "template": "green" if success else "red",
                "title": {"tag": "plain_text", "content": title},
            },
            "elements": elements,
        },
    }


def validate_webhook_url(webhook: str) -> None:
    parts = urlsplit(webhook)
    token = parts.path[len(WEBHOOK_PATH_PREFIX) :] if parts.path.startswith(WEBHOOK_PATH_PREFIX) else ""
    if (
        parts.scheme != "https"
        or parts.netloc != WEBHOOK_HOST
        or not parts.path.startswith(WEBHOOK_PATH_PREFIX)
        or not token
        or "/" in token
        or parts.query
        or parts.fragment
    ):
        raise ValueError("The release webhook must be a Feishu custom bot URL")


def send_card(webhook: str, payload: dict, request=request_json) -> None:
    validate_webhook_url(webhook)
    result = request(webhook, payload=payload)
    if not isinstance(result, dict) or result.get("code") != 0:
        raise RuntimeError("Feishu webhook rejected the release card")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dry-run", action="store_true")
    parser.add_argument("--output-dir", default="release-summary")
    args = parser.parse_args(argv)

    webhook = os.environ.get("FEISHU_WEBHOOK_URL", "")
    if not webhook and not args.dry_run:
        print("::warning::DOKOD_RELEASE_FEISHU_WEBHOOK_URL is not configured; skipping the release notification.")
        return 0

    github = GitHubClient(os.environ.get("GITHUB_REPOSITORY", ""), os.environ.get("GH_TOKEN", ""))
    summary = build_summary(os.environ, github)
    card = build_card(summary)

    output = Path(args.output_dir)
    output.mkdir(parents=True, exist_ok=True)
    (output / "release-summary.json").write_text(
        json.dumps(summary, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    (output / "feishu-card.json").write_text(
        json.dumps(card, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    print(
        f"Release notification: target=web variant={summary['variant']} status={summary['status']} "
        f"scope={summary['commitSource']} output={output} dryRun={args.dry_run}"
    )
    if not args.dry_run:
        send_card(webhook, card)
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except Exception as err:
        print(
            f"::error::Release notification step failed ({type(err).__name__}); inspect the retained evidence.",
            file=sys.stderr,
        )
        raise SystemExit(1)
