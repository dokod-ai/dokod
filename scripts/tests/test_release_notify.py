from __future__ import annotations

from datetime import datetime, timezone
import importlib.util
from pathlib import Path
import unittest

NOTIFY_PATH = Path(__file__).resolve().parents[2] / ".github/actions/release-notify/notify.py"
SPEC = importlib.util.spec_from_file_location("dokod_release_notify", NOTIFY_PATH)
assert SPEC and SPEC.loader
notify = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(notify)

BASE_SHA = "a" * 40
HEAD_SHA = "b" * 40


class ReleaseNotifyTest(unittest.TestCase):
    def test_matches_previous_variant_evidence_and_builds_green_card(self) -> None:
        class FakeGitHub:
            repository = "dokod-ai/dokod"

            def __call__(self, endpoint: str):
                if endpoint.startswith("actions/workflows/dokod-web-cloudflare.yml/runs?"):
                    return {
                        "workflow_runs": [
                            {
                                "id": 100,
                                "run_attempt": 1,
                                "path": ".github/workflows/dokod-web-cloudflare.yml",
                                "head_branch": "main",
                                "event": "workflow_dispatch",
                                "head_repository": {"full_name": "dokod-ai/dokod"},
                            },
                            {
                                "id": 99,
                                "run_attempt": 1,
                                "path": ".github/workflows/dokod-web-cloudflare.yml",
                                "head_branch": "main",
                                "event": "workflow_dispatch",
                                "head_repository": {"full_name": "dokod-ai/dokod"},
                            },
                            {
                                "id": 98,
                                "run_attempt": 1,
                                "path": ".github/workflows/dokod-web-cloudflare.yml",
                                "head_branch": "main",
                                "event": "workflow_dispatch",
                                "head_repository": {"full_name": "dokod-ai/dokod"},
                            },
                        ]
                    }
                if endpoint == "actions/runs/99/attempts/1/jobs?per_page=100&page=1":
                    return {
                        "total_count": 1,
                        "jobs": [
                            {
                                "conclusion": "success",
                                "steps": [
                                    {
                                        "name": f"Web deployed source (dokod.ai-landing): {'c' * 40}",
                                        "conclusion": "success",
                                    }
                                ],
                            }
                        ],
                    }
                if endpoint == "actions/runs/98/attempts/1/jobs?per_page=100&page=1":
                    return {
                        "total_count": 1,
                        "jobs": [
                            {
                                "conclusion": "success",
                                "steps": [
                                    {
                                        "name": f"Web deployed source (app.dokod.ai): {BASE_SHA}",
                                        "conclusion": "success",
                                    }
                                ],
                            }
                        ],
                    }
                if endpoint == f"compare/{BASE_SHA}...{HEAD_SHA}?per_page=100":
                    return {
                        "status": "ahead",
                        "total_commits": 2,
                        "commits": [
                            {
                                "sha": "1" * 40,
                                "parents": [{"sha": "0" * 40}],
                                "commit": {"message": "feat(web): improve chat scrolling\n\nbody"},
                            },
                            {
                                "sha": "2" * 40,
                                "parents": [{"sha": "0" * 40}, {"sha": "1" * 40}],
                                "commit": {"message": "Merge pull request #12"},
                            },
                        ],
                    }
                raise AssertionError(f"Unexpected endpoint: {endpoint}")

        env = {
            "RELEASE_STATUS": "success",
            "RELEASE_VARIANT": "app.dokod.ai",
            "RELEASE_SHA": HEAD_SHA,
            "GITHUB_REPOSITORY": "dokod-ai/dokod",
            "GITHUB_RUN_ID": "100",
            "GITHUB_REF_NAME": "main",
            "GITHUB_ACTOR": "operator",
        }
        summary = notify.build_summary(env, FakeGitHub())
        self.assertEqual(summary["baseSha"], BASE_SHA)
        self.assertEqual(summary["commitSource"], "compare")
        self.assertEqual(summary["highlights"], ["feat(web): improve chat scrolling"])

        card = notify.build_card(summary, now=datetime(2026, 12, 31, 0, 0, 0, tzinfo=timezone.utc))
        self.assertEqual(card["card"]["header"]["template"], "green")
        self.assertEqual(card["card"]["header"]["title"]["content"], "dokod Web（app.dokod.ai）发布成功")
        urls = [btn["url"] for btn in card["card"]["elements"][-1]["actions"]]
        self.assertEqual(
            urls,
            [
                "https://github.com/dokod-ai/dokod/actions/runs/100",
                f"https://github.com/dokod-ai/dokod/compare/{BASE_SHA}...{HEAD_SHA}",
            ],
        )

    def test_failure_card_and_webhook_validation(self) -> None:
        class EmptyGitHub:
            repository = "dokod-ai/dokod"

            def __call__(self, endpoint: str):
                if endpoint.startswith("actions/workflows/"):
                    return {"workflow_runs": []}
                if endpoint.startswith("commits?"):
                    return []
                raise AssertionError(endpoint)

        env = {
            "RELEASE_STATUS": "failure",
            "RELEASE_VARIANT": "dokod.ai-landing",
            "RELEASE_SHA": HEAD_SHA,
            "GITHUB_REPOSITORY": "dokod-ai/dokod",
            "GITHUB_RUN_ID": "101",
            "GITHUB_REF_NAME": "main",
            "GITHUB_ACTOR": "operator",
        }
        summary = notify.build_summary(env, EmptyGitHub())
        card = notify.build_card(summary, now=datetime(2026, 12, 31, 0, 0, 0, tzinfo=timezone.utc))
        self.assertEqual(card["card"]["header"]["template"], "red")
        self.assertIn("发布未完成", card["card"]["header"]["title"]["content"])

        with self.assertRaises(ValueError):
            notify.send_card("https://example.com/hook", card)
        with self.assertRaises(RuntimeError):
            notify.send_card(
                "https://open.feishu.cn/open-apis/bot/v2/hook/test",
                card,
                request=lambda *_args, **_kwargs: {"code": 19024},
            )
        sent = []
        notify.send_card(
            "https://open.feishu.cn/open-apis/bot/v2/hook/test",
            card,
            request=lambda url, payload=None: sent.append((url, payload)) or {"code": 0},
        )
        self.assertEqual(len(sent), 1)


if __name__ == "__main__":
    unittest.main()
