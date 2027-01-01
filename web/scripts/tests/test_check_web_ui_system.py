#!/usr/bin/env python3
"""Unit tests for web/scripts/check-web-ui-system.py (positive, negative, and ratchet cases)."""

from __future__ import annotations

import importlib.util
import io
import json
import pathlib
import subprocess
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout

SCRIPT_PATH = pathlib.Path(__file__).resolve().parents[1] / "check-web-ui-system.py"

_SPEC = importlib.util.spec_from_file_location("check_web_ui_system", SCRIPT_PATH)
assert _SPEC is not None and _SPEC.loader is not None
checker = importlib.util.module_from_spec(_SPEC)
_SPEC.loader.exec_module(checker)


def _minimal_valid_theme_css() -> str:
    flat_tokens = "\n".join(f"  {tok}: none;" for tok in checker.FLAT_NONE_TOKENS)
    bridge_tokens = "\n".join(
        f"  {tok}: #111111;" for tok in checker.REQUIRED_EXPRESSIVE_AND_BRIDGE_TOKENS
    )
    block_body = f"  --background: #ffffff;\n{flat_tokens}\n{bridge_tokens}"
    return (
        f":root {{\n{block_body}\n}}\n\n"
        f':root[data-theme="dark"] {{\n{block_body}\n}}\n\n'
        f"@media (prefers-color-scheme: dark) {{\n"
        f"  :root:not([data-theme='light']) {{\n{block_body}\n  }}\n"
        f"}}\n"
    )


def _write(root: pathlib.Path, rel_path: str, content: str) -> pathlib.Path:
    target = root / rel_path
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(content, encoding="utf-8")
    return target


def _create_valid_fixture(root: pathlib.Path) -> pathlib.Path:
    _write(root, "web/packages/ui-system/src/styles/theme.css", _minimal_valid_theme_css())
    _write(
        root,
        "web/packages/ui-system/package.json",
        json.dumps({"name": "@dokod/ui-system", "dependencies": {"lucide-react": "^1.0.0"}}),
    )
    _write(
        root,
        "web/packages/ui-system/src/components/button/index.tsx",
        'export function Button() { return <button className="bg-[var(--button-primary-bg)]" />; }\n',
    )
    _write(
        root,
        "web/apps/workbench/package.json",
        json.dumps({"name": "@dokod/web-workbench", "dependencies": {"@dokod/ui-system": "workspace:*"}}),
    )
    _write(
        root,
        "web/apps/workbench/src/styles.css",
        "#feed { background: var(--background); color: var(--text-primary); }\n"
        "#abc:hover { border-color: var(--border-1); fill: url(#abc); }\n",
    )
    _write(
        root,
        "web/apps/workbench/src/modules/demo/presentation/DemoPage.tsx",
        """import { Button } from "@dokod/ui-system/components/button";
import { Empty } from "@dokod/ui-system/components/empty";
import { PlusIcon } from "@dokod/ui-system/icons/system-icons";
import { Select } from "@dokod/ui-system/components/select";

// Trailing comment mentioning rogue package must not trigger:
const note = "Enter user prompt (optional)"; // import { Sparkles } from "lucide-react"

class DemoService {
  private confirm(v: string) {
    return v;
  }
  run() {
    return this.confirm("ok");
  }
}

export function DemoPage({ width }: { width: number }) {
  return (
    <section
      className="rounded-[var(--radius-card)] border border-[var(--border-1)] bg-[var(--card)] z-[var(--z-popover)]"
      style={{
        width,
        color: "var(--text-secondary)",
        backgroundImage:
          "radial-gradient(560px 280px at 50% 30%, color-mix(in srgb, var(--dokod-brand) 6%, transparent), transparent 72%)",
      }}
    >
      <a href="#feed">{note}</a>
      <svg viewBox="0 0 10 10"><rect fill="url(#abc)" stroke="url('#def')" /></svg>
      <input type="file" className="hidden" />
      <input type="range" min={1} max={3} />
      <input type="hidden" value="1" />
      <Select />
      <Empty variant="boxed" />
      <Button>
        <PlusIcon />
        Add
      </Button>
    </section>
  );
}
""",
    )
    _write(
        root,
        "web/apps/landing/src/landing/index.html",
        """<!doctype html>
<html lang="en">
  <head>
    <meta name="theme-color" content="#08090a" />
  </head>
  <body>
    <a href="#feed">PR #482</a>
    <div style="--g-col: var(--brand)"></div>
    <svg><rect fill="url(#abc)" /></svg>
    <input type="hidden" value="ok" />
  </body>
</html>
""",
    )
    _write(
        root,
        "web/apps/landing/src/landing/locales/en.ts",
        'export const copy = { badge: "PR #482 merged cleanly" };\n',
    )
    _write(
        root,
        "web/apps/landing/src/landing/landing.ts",
        'export const title = "dokod Workbench — Calm Precision";\n',
    )
    return _write(root, "web/scripts/web-ui-system-release.allow", "# empty baseline\n")


def _run_cli(root: pathlib.Path, *extra_args: str) -> tuple[int, str, str]:
    stdout = io.StringIO()
    stderr = io.StringIO()
    argv = ["--repo-root", str(root), *extra_args]
    with redirect_stdout(stdout), redirect_stderr(stderr):
        code = checker.main(argv)
    return code, stdout.getvalue(), stderr.getvalue()


class CheckWebUiSystemTests(unittest.TestCase):
    def test_compliant_fixture_passes_base_and_release_modes(self) -> None:
        """Compliant UI, trailing comment imports, CSS #feed, url(#abc), and var() gradients pass."""
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            _create_valid_fixture(root)

            code_base, out_base, err_base = _run_cli(root)
            self.assertEqual(code_base, 0, err_base)
            self.assertIn("check-web-ui-system: OK", out_base)

            code_rel, out_rel, err_rel = _run_cli(root, "--release", "--strict-ratchet")
            self.assertEqual(code_rel, 0, err_rel)
            self.assertIn("check-web-ui-system (--release): OK", out_rel)

    def test_blocks_rogue_ui_dependency_including_optional_and_npm_aliases(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            _create_valid_fixture(root)
            _write(
                root,
                "web/apps/workbench/package.json",
                json.dumps(
                    {
                        "name": "@dokod/web-workbench",
                        "dependencies": {
                            "@dokod/ui-system": "workspace:*",
                            "my-icons": "npm:lucide-react@^1.0.0",
                            "my-dialog": "npm:@radix-ui/react-dialog@^1.0.0",
                        },
                        "optionalDependencies": {
                            "sonner": "^2.0.0",
                        },
                    }
                ),
            )
            code, _, err = _run_cli(root, "--release")
            self.assertEqual(code, 1)
            self.assertIn("[rogue-ui-dependency]", err)
            self.assertIn("3 unregistered violation(s)", err)
            self.assertIn("npm:lucide-react", err)
            self.assertIn("npm:@radix-ui/react-dialog", err)
            self.assertIn("optionalDependencies.sonner", err)

    def test_blocks_rogue_ui_import_multiline_and_side_effect(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            _create_valid_fixture(root)
            _write(
                root,
                "web/apps/workbench/src/modules/demo/presentation/RogueImport.tsx",
                'import "lucide-react";\n'
                "import {\n"
                "  Sparkles,\n"
                "} from\n"
                '  "lucide-react";\n'
                "export const X = () => <Sparkles />;\n",
            )
            code, _, err = _run_cli(root, "--release")
            self.assertEqual(code, 1)
            self.assertIn("[rogue-ui-import]", err)
            self.assertIn("2 unregistered violation(s)", err)

    def test_blocks_tailwind_raw_palette(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            _create_valid_fixture(root)
            _write(
                root,
                "web/apps/workbench/src/modules/demo/presentation/WildColors.tsx",
                'export const Wild = () => <div className="bg-blue-500 text-slate-100 border-gray-200" />;\n',
            )
            code, _, err = _run_cli(root, "--release")
            self.assertEqual(code, 1)
            self.assertIn("[tailwind-raw-palette]", err)

    def test_blocks_tailwind_arbitrary_color_and_hardcoded_gradient_only(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            _create_valid_fixture(root)
            _write(
                root,
                "web/apps/workbench/src/modules/demo/presentation/ArbitraryColor.tsx",
                'export const Wild = () => <div className="bg-[#3b82f6] shadow-[0_0_20px_rgba(59,130,246,0.5)] bg-[linear-gradient(90deg,var(--card),transparent)]" />;\n',
            )
            code, _, err = _run_cli(root, "--release")
            self.assertEqual(code, 1)
            self.assertIn("[tailwind-arbitrary-color]", err)
            self.assertIn("2 unregistered violation(s)", err)

    def test_blocks_native_browser_dialogs_with_spaces_and_dialog_tag(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            _create_valid_fixture(root)
            _write(
                root,
                "web/apps/workbench/src/modules/demo/presentation/NativeDialog.tsx",
                'export function Bad() { window.alert ("Oops"); if (window.confirm("Delete?")) return <dialog open>hi</dialog>; return null; }\n',
            )
            code, _, err = _run_cli(root, "--release")
            self.assertEqual(code, 1)
            self.assertIn("[native-browser-dialog]", err)
            self.assertIn("3 unregistered violation(s)", err)

    def test_blocks_raw_form_controls_and_rejects_data_type_hidden_bypass(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            _create_valid_fixture(root)
            _write(
                root,
                "web/apps/workbench/src/modules/demo/presentation/RawForm.tsx",
                'export const Form = () => <div><select><option>A</option></select><input type="text" data-type="hidden" /><textarea /></div>;\n',
            )
            code, _, err = _run_cli(root, "--release")
            self.assertEqual(code, 1)
            self.assertIn("[raw-form-control]", err)
            self.assertIn("3 unregistered violation(s)", err)

    def test_blocks_single_line_and_multiline_core_token_override(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            _create_valid_fixture(root)
            _write(
                root,
                "web/apps/workbench/src/modules/demo/presentation/demo.css",
                ".wild-inline { --card: var(--surface-inset); }\n"
                ".wild-multi {\n  --background: var(--surface-well);\n}\n",
            )
            code, _, err = _run_cli(root, "--release")
            self.assertEqual(code, 1)
            self.assertIn("[core-token-override]", err)
            self.assertIn("2 unregistered violation(s)", err)

    def test_blocks_conic_gradient_and_dashed_border(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            _create_valid_fixture(root)
            _write(
                root,
                "web/apps/workbench/src/modules/demo/presentation/WildEmpty.tsx",
                'export const WildEmpty = () => <div className="border border-dashed p-6">Empty</div>;\n',
            )
            _write(
                root,
                "web/apps/workbench/src/modules/demo/presentation/glow.css",
                ".glow { background: conic-gradient(from 0deg, var(--dokod-brand), transparent); }\n",
            )
            code, _, err = _run_cli(root, "--release")
            self.assertEqual(code, 1)
            self.assertIn("[dashed-border]", err)
            self.assertIn("[app-conic-gradient]", err)

    def test_blocks_inline_hardcoded_visual_and_z50_and_jsx_zindex(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            _create_valid_fixture(root)
            _write(
                root,
                "web/apps/workbench/src/modules/demo/presentation/InlineWild.tsx",
                'export const Wild = () => (\n'
                '  <div className="z-50 z-[9999]" style={{ color: "#ff0055", zIndex: 999, backgroundImage: "linear-gradient(90deg, red, blue)" }} />\n'
                ");\n",
            )
            code, _, err = _run_cli(root, "--release")
            self.assertEqual(code, 1)
            self.assertIn("[inline-style-hardcoded-visual]", err)
            self.assertIn("[magic-z-index]", err)
            self.assertIn("3 unregistered violation(s)", err)
            self.assertIn("[app-raw-color]", err)

    def test_blocks_landing_index_html_and_ts_template_violations(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            _create_valid_fixture(root)
            _write(
                root,
                "web/apps/landing/src/landing/index.html",
                """<!doctype html>
<html>
  <head>
    <style>.bad { --card: var(--bg); color: #123456; z-index: 80; }</style>
  </head>
  <body>
    <p>Fast \u00b7 Reliable</p>
    <dialog open>Native</dialog>
    <input type="text" data-type="hidden" />
    <div style="background: #ff0000"></div>
    <svg><path fill="#E01E5A" /></svg>
  </body>
</html>
""",
            )
            _write(
                root,
                "web/apps/landing/src/landing/landing.ts",
                'export const tpl = `<dialog open><select><option>A</option></select></dialog>`;\n',
            )
            code, _, err = _run_cli(root, "--release")
            self.assertEqual(code, 1)
            self.assertIn("[landing-middle-dot]", err)
            self.assertIn("[native-browser-dialog]", err)
            self.assertIn("[raw-form-control]", err)
            self.assertIn("[app-raw-color]", err)
            self.assertIn("[inline-style-hardcoded-visual]", err)
            self.assertIn("[core-token-override]", err)
            self.assertIn("[magic-z-index]", err)
            self.assertIn("landing/index.html", err)
            self.assertIn("landing/landing.ts", err)

    def test_blocks_base_modal_scrim(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            _create_valid_fixture(root)
            _write(
                root,
                "web/apps/workbench/src/modules/demo/presentation/BadModal.tsx",
                'export const M = () => <DialogContent withOverlay={false}>Hi</DialogContent>;\n',
            )
            code, _, err = _run_cli(root, "--release")
            self.assertEqual(code, 1)
            self.assertIn("[modal-scrim]", err)

    def test_ratchet_allowlist_passes_at_cap_blocks_growth_and_enforces_strict_tighten(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            _create_valid_fixture(root)
            rel_file = "web/apps/workbench/src/modules/demo/presentation/legacy.css"
            _write(root, rel_file, ".a { color: #123456; }\n.b { background: #654321; }\n")
            _write(
                root,
                "web/scripts/web-ui-system-release.allow",
                f"app-raw-color {rel_file} 2  # debt: legacy colors\n",
            )

            # Exact baseline match passes both release and strict-ratchet.
            code_ok, _, err_ok = _run_cli(root, "--release", "--strict-ratchet")
            self.assertEqual(code_ok, 0, err_ok)

            # Adding a 3rd raw color exceeds baseline and is blocked.
            _write(
                root,
                rel_file,
                ".a { color: #123456; }\n.b { background: #654321; }\n.c { border-color: #abcdef; }\n",
            )
            code_grow, _, err_grow = _run_cli(root, "--release")
            self.assertEqual(code_grow, 1)
            self.assertIn("exceeded ratchet baseline (3 > 2", err_grow)

            # Shrinking to 1 passes non-strict release with tighten notice, fails strict-ratchet.
            _write(root, rel_file, ".a { color: #123456; }\n")
            code_shrink, out_shrink, err_shrink = _run_cli(root, "--release")
            self.assertEqual(code_shrink, 0, err_shrink)
            self.assertIn("[ratchet-tighten]", out_shrink)

            code_strict, _, err_strict = _run_cli(root, "--release", "--strict-ratchet")
            self.assertEqual(code_strict, 1)
            self.assertIn("[ratchet-tighten]", err_strict)

    def test_baseline_anti_inflation_blocks_new_or_raised_debt_via_file_and_git_ref(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            _create_valid_fixture(root)
            rel_file = "web/apps/workbench/src/modules/demo/presentation/legacy.css"
            _write(root, rel_file, ".a { color: #123456; }\n")
            _write(
                root,
                "web/scripts/web-ui-system-release.allow",
                f"app-raw-color {rel_file} 1  # debt: legacy color\n",
            )
            baseline_file = _write(
                root,
                "tmp-baseline.allow",
                f"app-raw-color {rel_file} 1  # debt: legacy color\n",
            )

            # Matching baseline passes.
            code_ok, _, err_ok = _run_cli(
                root,
                "--release",
                "--strict-ratchet",
                "--baseline-allowlist",
                str(baseline_file),
            )
            self.assertEqual(code_ok, 0, err_ok)

            # Raising an existing debt cap is blocked even if file now has 2 hits.
            _write(root, rel_file, ".a { color: #123456; }\n.b { color: #654321; }\n")
            _write(
                root,
                "web/scripts/web-ui-system-release.allow",
                f"app-raw-color {rel_file} 2  # debt: legacy color\n",
            )
            code_raise, _, err_raise = _run_cli(
                root,
                "--release",
                "--strict-ratchet",
                "--baseline-allowlist",
                str(baseline_file),
            )
            self.assertEqual(code_raise, 1)
            self.assertIn("[ratchet-inflation]", err_raise)
            self.assertIn("(1 -> 2)", err_raise)

            # Adding a brand new debt key is blocked.
            other_file = "web/apps/workbench/src/modules/demo/presentation/other.css"
            _write(root, rel_file, ".a { color: #123456; }\n")
            _write(root, other_file, ".x { border-style: dashed; }\n")
            _write(
                root,
                "web/scripts/web-ui-system-release.allow",
                f"app-raw-color {rel_file} 1  # debt: legacy color\n"
                f"dashed-border {other_file} 1  # debt: new dashed debt\n",
            )
            code_new, _, err_new = _run_cli(
                root,
                "--release",
                "--strict-ratchet",
                "--baseline-allowlist",
                str(baseline_file),
            )
            self.assertEqual(code_new, 1)
            self.assertIn("[ratchet-inflation]", err_new)
            self.assertIn("cannot add new debt entry", err_new)

            # Real git --baseline-ref check.
            _write(
                root,
                "web/scripts/web-ui-system-release.allow",
                f"app-raw-color {rel_file} 1  # debt: legacy color\n",
            )
            (root / other_file).unlink()
            baseline_file.unlink()
            subprocess.run(["git", "-C", str(root), "init", "-q"], check=True)
            subprocess.run(["git", "-C", str(root), "config", "user.email", "test@example.com"], check=True)
            subprocess.run(["git", "-C", str(root), "config", "user.name", "Test"], check=True)
            subprocess.run(["git", "-C", str(root), "add", "."], check=True)
            subprocess.run(["git", "-C", str(root), "commit", "-q", "-m", "base"], check=True)

            code_git_ok, _, err_git_ok = _run_cli(
                root, "--release", "--strict-ratchet", "--baseline-ref", "HEAD"
            )
            self.assertEqual(code_git_ok, 0, err_git_ok)

            _write(root, rel_file, ".a { color: #123456; }\n.b { color: #654321; }\n")
            _write(
                root,
                "web/scripts/web-ui-system-release.allow",
                f"app-raw-color {rel_file} 2  # debt: sneaked extra debt\n",
            )
            code_git_fail, _, err_git_fail = _run_cli(
                root, "--release", "--strict-ratchet", "--baseline-ref", "HEAD"
            )
            self.assertEqual(code_git_fail, 1)
            self.assertIn("[ratchet-inflation]", err_git_fail)

    def test_first_release_checks_debt_against_committed_sources(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            allowlist = _create_valid_fixture(root)
            allowlist.unlink()
            rel_file = "web/apps/workbench/src/modules/demo/presentation/legacy.css"
            _write(root, rel_file, ".legacy { color: #123456; }\n")
            subprocess.run(["git", "-C", str(root), "init", "-q"], check=True)
            subprocess.run(["git", "-C", str(root), "add", "."], check=True)
            subprocess.run(
                ["git", "-C", str(root), "-c", "user.email=test@example.com",
                 "-c", "user.name=Test", "commit", "-qm", "before the release gate"],
                check=True,
            )

            allowlist.write_text(f"app-raw-color {rel_file} 1  # debt: existing color\n", encoding="utf-8")
            code, _, errors = _run_cli(root, "--release", "--strict-ratchet", "--baseline-ref", "HEAD")
            self.assertEqual(code, 0, errors)

            _write(root, rel_file, ".legacy { color: #123456; background: #654321; }\n")
            allowlist.write_text(f"app-raw-color {rel_file} 2  # debt: two colors\n", encoding="utf-8")
            code, _, errors = _run_cli(root, "--release", "--strict-ratchet", "--baseline-ref", "HEAD")
            self.assertEqual(code, 1)
            self.assertIn("[ratchet-inflation]", errors)
            self.assertIn("(1 -> 2)", errors)

    def test_ratchet_rejects_zero_tolerance_exemptions_empty_reasons_and_stale_files(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            _create_valid_fixture(root)

            # Zero-tolerance rules cannot be exempted in allowlist.
            for rule in sorted(checker.ZERO_TOLERANCE_RELEASE_RULES):
                _write(
                    root,
                    "web/scripts/web-ui-system-release.allow",
                    f"{rule} web/apps/workbench/src/styles.css 1  # allowed: trying to bypass\n",
                )
                code_zt, _, err_zt = _run_cli(root, "--release")
                self.assertEqual(code_zt, 1)
                self.assertIn("zero-tolerance rule", err_zt)

            # Empty `# allowed:` or `# debt:` reason must be rejected.
            for bad_line in (
                "app-raw-color web/apps/workbench/src/styles.css 1  # allowed:\n",
                "app-raw-color web/apps/workbench/src/styles.css 1  # allowed:   \n",
                "app-raw-color web/apps/workbench/src/styles.css 1  # debt: ---\n",
                "app-raw-color web/apps/workbench/src/styles.css 1\n",
            ):
                _write(root, "web/scripts/web-ui-system-release.allow", bad_line)
                code_bad, _, err_bad = _run_cli(root, "--release")
                self.assertEqual(code_bad, 1)
                self.assertIn("[allowlist]", err_bad)

            # Stale/deleted file in allowlist must be rejected.
            _write(
                root,
                "web/scripts/web-ui-system-release.allow",
                "app-raw-color web/apps/workbench/src/ghost.css 1  # debt: deleted file\n",
            )
            code_missing, _, err_missing = _run_cli(root, "--release")
            self.assertEqual(code_missing, 1)
            self.assertIn("[allowlist-stale]", err_missing)


if __name__ == "__main__":
    unittest.main()
