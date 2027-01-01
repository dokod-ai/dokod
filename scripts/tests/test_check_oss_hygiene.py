from __future__ import annotations

import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

SCRIPT = Path(__file__).resolve().parents[1] / "check-oss-hygiene.py"


class CheckOssHygieneTest(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmp.cleanup)
        self.repo = Path(self._tmp.name)

    def write(self, rel: str, content: str) -> None:
        path = self.repo / rel
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(content, encoding="utf-8")

    def run_check(self) -> subprocess.CompletedProcess[str]:
        return subprocess.run(
            [sys.executable, str(SCRIPT), "--root", str(self.repo)],
            capture_output=True,
            text=True,
        )

    def test_clean_repo_and_italian_locale_pass(self) -> None:
        self.write("README.md", "# dokod\n")
        self.write("prompts/persona/balanced/it.md", "Tutti i passaggi sono chiari.\n")
        self.write(
            "web/apps/workbench/src/i18n/locales/it.agent.ts",
            'export const copy = { all: "Tutti" };\n',
        )
        self.write(
            "web/apps/landing/src/landing/i18n/blog.ts",
            "export const it = { all: 'Tutti gli articoli' };\n",
        )
        res = self.run_check()
        self.assertEqual(res.returncode, 0, res.stdout + res.stderr)

    def test_rejects_forbidden_tokens(self) -> None:
        cases = [
            ("a.ts", 'const repo = "tutti-lab/dokod";\n', "tutti-lab"),
            ("b.ts", 'const host = "tutti.internal";\n', "tutti."),
            ("c.ts", "const key = tutti_token;\n", "tutti_"),
            ("d.ts", "const bucket = 'nexight-prod';\n", "nexight"),
            ("e.md", "Run on Agent37 cloud.\n", "Agent37"),
            ("f.ts", "const appId = 20004242;\n", "20004242"),
            ("g.md", "See backend/internal/server/errors.go\n", "backend/"),
            ("h.md", "See sandboxes/agent/main.go\n", "sandboxes/"),
            ("i.ts", "const label = 'tutti';\n", "non-Italian"),
        ]
        for filename, content, expected in cases:
            with self.subTest(filename=filename):
                sub = self.repo / f"case_{filename}"
                sub.mkdir(parents=True, exist_ok=True)
                (sub / filename).write_text(content, encoding="utf-8")
                res = subprocess.run(
                    [sys.executable, str(SCRIPT), "--root", str(sub)],
                    capture_output=True,
                    text=True,
                )
                self.assertEqual(res.returncode, 1, res.stdout + res.stderr)
                self.assertIn(expected, res.stderr)

    def test_rejects_tutti_lab_even_inside_italian_locale(self) -> None:
        self.write("prompts/persona/balanced/it.md", "Repo: tutti-lab/dokod\n")
        res = self.run_check()
        self.assertEqual(res.returncode, 1, res.stdout + res.stderr)
        self.assertIn("tutti-lab", res.stderr)

    def test_rejects_forbidden_top_level_directories(self) -> None:
        self.write("backend/main.go", "package main\n")
        self.write("sandboxes/README.md", "# private\n")
        res = self.run_check()
        self.assertEqual(res.returncode, 1, res.stdout + res.stderr)
        self.assertIn("backend", res.stderr)
        self.assertIn("sandboxes", res.stderr)


if __name__ == "__main__":
    unittest.main()
