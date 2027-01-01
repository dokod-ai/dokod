#!/usr/bin/env python3
"""Generates and checks Web inline HTML theme assets from the ui-system theme.

Inline HTML pages (`InlineHtml` in docs/glossary.md) style themselves with the
tokens listed in TOKENS. This script resolves each token's light and dark value
from ui-system's theme.css (with the generated renderer theme), plus the values
that change when the page sits in a chat bubble or on the chat canvas, into:

1. `web/packages/ui-system/src/styles/generated/inline-html-theme.css`
2. The marked inline HTML surface fade block in
   `web/apps/workbench/src/shared/chat/chat.css`
3. `contracts/client/inline-html-theme.css` (exported snapshot for Server/Sandbox consumers)

Usage: web/scripts/generate-inline-html-theme.py [--check]
"""

from __future__ import annotations

import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
STYLES = ROOT / "web/packages/ui-system/src/styles"
SOURCES = [STYLES / "generated/renderer-theme.css", STYLES / "theme.css"]
OUTPUT = STYLES / "generated/inline-html-theme.css"
CLIENT_CONTRACT_THEME = ROOT / "contracts/client/inline-html-theme.css"
WORKBENCH_CHAT_CSS = ROOT / "web/apps/workbench/src/shared/chat/chat.css"

# The inline HTML theme contract. Renaming or removing a token breaks pages
# that already use it.
TOKENS = [
    "--text-primary",
    "--text-secondary",
    "--text-tertiary",
    "--text-link",
    "--background-session-flow",
    "--card",
    "--popover",
    "--surface-inset",
    "--muted",
    "--border-1",
    "--border-2",
    "--floating-edge",
    "--shadow-floating",
    "--transparency-hover",
    "--brand-primary",
    "--brand-foreground",
    "--dokod-brand-soft",
    "--success",
    "--warning",
    "--danger",
    "--surface-success-subtle",
    "--surface-warning-subtle",
    "--surface-danger-subtle",
    *[f"--viz-{index}" for index in range(1, 9)],
    "--radius-card",
    "--radius-control",
    "--font-ui",
    "--font-mono-system",
    "--text-body",
    "--text-body--line-height",
]

# What changes when a page blends into the surface behind it instead of sitting
# on its own card (`InlineHtmlBackdrop` in docs/glossary.md). The canvas token
# follows the chat color; the rest shifts so panels, cards and small text keep
# the contrast they have on the default canvas. Each entry is (light, dark).
BACKDROPS: dict[str, tuple[dict[str, str], dict[str, str]]] = {
    "bubble": (
        {
            "--text-tertiary": "#66666b",
            "--background-session-flow": "var(--chat-assistant-bubble-bg)",
            "--surface-inset": "#ebebed",
            "--muted": "#ebebed",
        },
        {
            "--background-session-flow": "var(--chat-assistant-bubble-bg)",
            "--card": "#2e3034",
            "--popover": "#2e3034",
            "--muted": "#383a3f",
        },
    ),
    "canvas": (
        {"--background-session-flow": "var(--chat-canvas-bg)"},
        {"--background-session-flow": "var(--chat-canvas-bg)"},
    ),
}

CHAT_SURFACE_START = "/* BEGIN GENERATED: inline-html-surface-theme (web/scripts/generate-inline-html-theme.py) */"
CHAT_SURFACE_END = "/* END GENERATED: inline-html-surface-theme */"

LIGHT = ":root"
DARK = ':root[data-theme="dark"]'
CHAT_LIGHT = ":is(.chat-pane, .chat-viewport, .dokod-inline-card-host)"
CHAT_DARK = f"{DARK} {CHAT_LIGHT}"
VAR = re.compile(r"var\(\s*(--[\w-]+)\s*(?:,\s*([^()]*))?\)")


def top_level_rules(css: str) -> list[tuple[str, str]]:
    """Returns (selector, body) for each top-level rule, skipping at-rules."""
    css = re.sub(r"/\*.*?\*/", "", css, flags=re.S)
    rules: list[tuple[str, str]] = []
    depth = 0
    start = 0
    selector = ""
    for index, char in enumerate(css):
        if char == "{":
            if depth == 0:
                selector = css[start:index].strip()
                start = index + 1
            depth += 1
        elif char == "}":
            depth -= 1
            if depth == 0:
                if not selector.startswith("@"):
                    rules.append((selector, css[start:index]))
                start = index + 1
        elif char == ";" and depth == 0:
            start = index + 1
    return rules


def declarations(body: str) -> dict[str, str]:
    result: dict[str, str] = {}
    for part in body.split(";"):
        name, _, value = part.partition(":")
        name = name.strip()
        if name.startswith("--"):
            result[name] = " ".join(value.split())
    return result


def collect(
    sources: list[Path], light_selector: str, dark_selector: str
) -> tuple[dict[str, str], dict[str, str]]:
    light: dict[str, str] = {}
    dark: dict[str, str] = {}
    for source in sources:
        for selector, body in top_level_rules(source.read_text(encoding="utf-8")):
            if selector == light_selector:
                light.update(declarations(body))
            elif selector == dark_selector:
                dark.update(declarations(body))
    return light, dark


def resolve(name: str, scopes: list[dict[str, str]], seen: tuple[str, ...] = ()) -> str:
    if name in seen:
        raise SystemExit(f"inline HTML theme: {name} references itself")
    value = next((scope[name] for scope in scopes if name in scope), None)
    if value is None:
        raise SystemExit(f"inline HTML theme: {name} is not defined in the ui-system theme")

    def replace(match: re.Match[str]) -> str:
        inner, fallback = match.group(1), match.group(2)
        if fallback is not None and not any(inner in scope for scope in scopes):
            return fallback.strip()
        return resolve(inner, scopes, (*seen, name))

    while VAR.search(value):
        value = VAR.sub(replace, value)
    return value


def resolve_all() -> tuple[dict[str, str], dict[str, str]]:
    light, dark = collect(SOURCES, LIGHT, DARK)
    light_values = {token: resolve(token, [light]) for token in TOKENS}
    dark_values = {token: resolve(token, [dark, light]) for token in TOKENS}
    return light_values, dark_values


def resolve_backdrops() -> dict[str, tuple[dict[str, str], dict[str, str]]]:
    light, dark = collect(SOURCES, LIGHT, DARK)
    chat_light, chat_dark = collect([WORKBENCH_CHAT_CSS], CHAT_LIGHT, CHAT_DARK)
    chat_root_light, chat_root_dark = collect([WORKBENCH_CHAT_CSS], LIGHT, DARK)

    def values(
        overrides: dict[str, str], scopes: list[dict[str, str]]
    ) -> dict[str, str]:
        unknown = [token for token in overrides if token not in TOKENS]
        if unknown:
            raise SystemExit(f"inline HTML theme: backdrop overrides unknown tokens {unknown}")
        return {token: resolve(token, [overrides, *scopes]) for token in overrides}

    return {
        name: (
            values(light_overrides, [chat_light, chat_root_light, light]),
            values(
                dark_overrides,
                [chat_dark, chat_light, chat_root_dark, chat_root_light, dark, light],
            ),
        )
        for name, (light_overrides, dark_overrides) in BACKDROPS.items()
    }


def render_css(light_values: dict[str, str], dark_values: dict[str, str]) -> str:
    def block(selector: str, values: dict[str, str], indent: str = "") -> str:
        lines = [f"{indent}{selector} {{"]
        lines += [f"{indent}  {token}: {value};" for token, value in values.items()]
        lines.append(f"{indent}}}")
        return "\n".join(lines)

    # `:where()` keeps the specificity of the default blocks, so a page's own
    # `:root` values still win.
    backdrop_blocks: list[str] = []
    for name, (light_overrides, dark_overrides) in resolve_backdrops().items():
        scope = f':where([data-dokod-backdrop="{name}"])'
        backdrop_blocks += [
            "",
            block(f"{LIGHT}{scope}", light_overrides),
            "",
            block(f"{DARK}{scope}", dark_overrides),
        ]

    return "\n".join(
        [
            "/* Generated by web/scripts/generate-inline-html-theme.py from the ui-system theme. Do not edit it directly. */",
            block(LIGHT, light_values),
            "",
            block(DARK, dark_values),
            "",
            "@media (prefers-color-scheme: dark) {",
            block(':root:not([data-theme="light"])', dark_values, "  "),
            "}",
            *backdrop_blocks,
            "",
        ]
    )


def render_workbench_chat_surface(
    light_values: dict[str, str], dark_values: dict[str, str]
) -> str:
    isolated = (
        ":is([data-inline-html-surface][data-inline-html-theme-mismatch=\"true\"], "
        "[data-inline-html-lightbox-surface], .chat-html-cover__iframe)"
    )
    return "\n".join(
        [
            f'{isolated}[data-inline-html-theme="light"] {{',
            f'  --inline-html-surface-bg: {light_values["--background-session-flow"]};',
            "  --inline-html-fade-bg: var(--inline-html-surface-bg);",
            f'  --inline-html-fade-fg: {light_values["--text-secondary"]};',
            "  --inline-html-surface-fg: var(--inline-html-fade-fg);",
            f'  --inline-html-fade-fg-hover: {light_values["--text-primary"]};',
            "  --inline-html-fade-hover-tint: rgb(0 0 0 / 5%);",
            "}",
            f'{isolated}[data-inline-html-theme="dark"] {{',
            f'  --inline-html-surface-bg: {dark_values["--background-session-flow"]};',
            "  --inline-html-fade-bg: var(--inline-html-surface-bg);",
            f'  --inline-html-fade-fg: {dark_values["--text-secondary"]};',
            "  --inline-html-surface-fg: var(--inline-html-fade-fg);",
            f'  --inline-html-fade-fg-hover: {dark_values["--text-primary"]};',
            "  --inline-html-fade-hover-tint: rgb(255 255 255 / 8%);",
            "}",
        ]
    )


def replace_marked_block(
    text: str, start_marker: str, end_marker: str, body: str, path: Path
) -> str:
    before, sep1, rest = text.partition(start_marker)
    _, sep2, after = rest.partition(end_marker)
    if not sep1 or not sep2:
        raise SystemExit(f"inline HTML theme: missing markers in {path.relative_to(ROOT)}")
    return f"{before}{start_marker}\n{body}\n{end_marker}{after}"


def expected_targets(
    light_values: dict[str, str], dark_values: dict[str, str]
) -> list[tuple[Path, str]]:
    css_content = render_css(light_values, dark_values)
    chat_current = WORKBENCH_CHAT_CSS.read_text(encoding="utf-8")
    chat_updated = replace_marked_block(
        chat_current,
        CHAT_SURFACE_START,
        CHAT_SURFACE_END,
        render_workbench_chat_surface(light_values, dark_values),
        WORKBENCH_CHAT_CSS,
    )
    return [
        (OUTPUT, css_content),
        (CLIENT_CONTRACT_THEME, css_content),
        (WORKBENCH_CHAT_CSS, chat_updated),
    ]


def main() -> int:
    check = "--check" in sys.argv[1:]
    light_values, dark_values = resolve_all()
    targets = expected_targets(light_values, dark_values)
    drifted = [
        (path, expected)
        for path, expected in targets
        if not path.exists() or path.read_text(encoding="utf-8") != expected
    ]
    if check:
        if drifted:
            rel_list = ", ".join(str(path.relative_to(ROOT)) for path, _ in drifted)
            sys.exit(
                f"inline HTML theme is out of date ({rel_list}); run python3 web/scripts/generate-inline-html-theme.py"
            )
        print(f"inline HTML theme (web): OK ({len(targets)} synced files)")
        return 0
    for path, expected in drifted:
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(expected, encoding="utf-8")
    return 0


if __name__ == "__main__":
    sys.exit(main())
