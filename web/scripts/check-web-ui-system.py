#!/usr/bin/env python3
"""Static guardrail checks for @dokod/ui-system and dokod frontend UI governance.

Default mode (used in `cd web && corepack pnpm check`):
  Checks shared UI-system integrity (no deep imports, no raw colors in ui-system
  components/expressive, no raw hex in workbench styles.css, dark theme symmetry,
  flat foundation tokens, Bencho bridge tokens, no conic rim sweeps in expressive,
  no U+00B7 middle dots in UI copy, modal overlay scrim enforcement).

Release mode (`--release`, used by `make verify-web-ui-release` and Web production deploy):
  Runs all default checks plus strict product-app anti-wild-UI checks backed by a
  shrink-only baseline allowlist (`web/scripts/web-ui-system-release.allow`):
  - rogue-ui-dependency: forbid third-party UI/icon packages outside @dokod/ui-system
  - rogue-ui-import: forbid importing raw icon/UI libraries instead of @dokod/ui-system
  - tailwind-raw-palette: forbid Tailwind default color palette classes (bg-blue-500, etc.)
  - tailwind-arbitrary-color: forbid Tailwind arbitrary raw colors/hardcoded gradients (bg-[#...], etc.)
  - native-browser-dialog: forbid window.alert/confirm/prompt and raw <dialog>
  - raw-form-control: forbid raw <select>, <textarea>, and non-file/range/hidden <input>
  - core-token-override: forbid redefining core surface/border tokens in app CSS
  - app-conic-gradient: forbid conic-gradient() / repeating-conic-gradient() in apps
  - dashed-border: forbid dashed wireframe borders/empty states
  - inline-style-hardcoded-visual: forbid inline styles with raw colors or hardcoded gradients
  - magic-z-index: forbid hardcoded high z-index (>= 50) outside --z-* tokens
  - app-raw-color: forbid raw hex/rgb/rgba/hsl/hsla color literals in app TS/TSX/CSS/HTML
  - landing-middle-dot: forbid U+00B7 middle dot separators in Landing copy/HTML/CSS

Supports `--strict-ratchet` (fail when counts drop below allowlist caps so freed headroom
cannot be quietly refilled) and `--baseline-ref <git-ref>` / `--baseline-allowlist <path>`
(fail if `debt:` entries are added or raised compared to the baseline allowlist).
"""

from __future__ import annotations

import argparse
from collections import Counter
import json
import os
import pathlib
import re
import subprocess
import sys
import tarfile
import tempfile
from typing import NamedTuple

REPO_ROOT = pathlib.Path(__file__).resolve().parents[2]
DEFAULT_ALLOWLIST_REL = "web/scripts/web-ui-system-release.allow"

SKIP_DIRS = {"node_modules", "dist", ".turbo", ".vite", "output"}

RAW_COLOR_ALLOWLIST = {
    "web/packages/ui-system/src/components/highlighted-code/codePalette.generated.ts",
}

RAW_COLOR_RE = re.compile(r"(?:#[0-9a-fA-F]{3,8}\b|\brgba?\s*\()")
APP_SCRIPT_RAW_COLOR_RE = re.compile(
    r"(?:#[0-9a-fA-F]{3}(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{5})?\b|\b(?:rgba?|hsla?)\s*\()"
)
APP_CSS_RAW_COLOR_RE = re.compile(r"(?:#[0-9a-fA-F]{3,8}\b|\b(?:rgba?|hsla?)\s*\()")
EXTENDED_RAW_COLOR_FUNC_RE = re.compile(r"\b(?:oklch|oklab|lab|lch)\s*\(")
DEEP_IMPORT_RE = re.compile(r"""['"]@dokod/ui-system/src/""")
CSS_VAR_DECL_RE = re.compile(r"^\s*(--[a-zA-Z0-9_-]+)\s*:", re.MULTILINE)
CSS_PROP_NAME_RE = re.compile(r"^(?:--[a-zA-Z0-9_-]+|[a-zA-Z_-][a-zA-Z0-9_-]*)$")

JSX_MIDDLE_DOT_TEXT_RE = re.compile(r"(?:>|\})[^<{]*\u00b7[^<{]*(?:<|\{)")
UI_SEPARATOR_MIDDLE_DOT_RE = re.compile(
    r"""(?:\.join\(\s*['"`][^'"`]*\u00b7[^'"`]*['"`]\s*\)|['"`][^'"`]*\s\u00b7\s[^'"`]*['"`])"""
)
CSS_CONTENT_MIDDLE_DOT_RE = re.compile(r"\bcontent\s*:[^\n;]*\u00b7")
MODAL_TAG_START_RE = re.compile(r"<(DialogContent|ConfirmationDialog)(?=[\s/>])")
WITH_OVERLAY_FALSE_RE = re.compile(r"\bwithOverlay\s*=\s*\{\s*false\s*\}")

FLAT_NONE_TOKENS = (
    "--button-primary-sheen",
    "--button-primary-bevel",
    "--control-surface-sheen",
    "--control-surface-shadow",
    "--surface-well-shadow",
    "--surface-segment-active-sheen",
    "--shadow-card-subtle",
    "--input-shadow",
)

REQUIRED_EXPRESSIVE_AND_BRIDGE_TOKENS = (
    "--ink-wash-4",
    "--ink-wash-6",
    "--ink-wash-10",
    "--ink-wash-16",
    "--ink-solid",
    "--ink-on-solid",
    "--chroma-blue",
    "--chroma-orchid",
    "--chroma-orange",
    "--chroma-amber",
    "--chroma-green",
    "--chroma-lemon",
    "--chroma-red",
    "--chroma-signal",
    "--viz-1",
    "--viz-8",
    "--ink",
    "--fill-on",
    "--fill-slab",
    "--pane-edge",
    "--signal",
)

# Release-gate rules (anti-wild-UI guardrails)
FORBIDDEN_UI_PACKAGES = (
    "lucide-react",
    "radix-ui",
    "@radix-ui",
    "sonner",
    "vaul",
    "@heroicons",
    "react-icons",
    "@mui",
    "antd",
    "@chakra-ui",
    "@headlessui",
    "@mantine",
    "framer-motion",
    "@fortawesome",
)

FORBIDDEN_PKG_PATTERN = "|".join(re.escape(pkg) for pkg in FORBIDDEN_UI_PACKAGES)

ROGUE_UI_IMPORT_RE = re.compile(
    rf"""(?:(?:^|[;\n{{}}])\s*import\s+|\bfrom\s+|\b(?:import|require)\s*\(\s*)['"](?:{FORBIDDEN_PKG_PATTERN})(?:/[^'"]*)?['"]""",
    re.MULTILINE,
)

TAILWIND_RAW_PALETTE_RE = re.compile(
    r"(?<![-\w])(?:bg|text|border|ring|fill|stroke|from|via|to|outline|divide|decoration|accent|caret|shadow)-"
    r"(?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-"
    r"\d{2,3}(?:/\d+)?\b"
)

TAILWIND_ARBITRARY_CLASS_RE = re.compile(
    r"(?<![-\w])(?:bg|text|border|ring|fill|stroke|from|via|to|outline|divide|decoration|accent|caret|shadow)-\[([^\]]+)\]"
)

NATIVE_BROWSER_CALL_RE = re.compile(
    r"(?:(?<!\.)(?<!function\s)(?<!async\s)(?<!private\s)(?<!public\s)(?<!protected\s)\b(?:alert|confirm|prompt)"
    r"|\b(?:window|globalThis)\.(?:alert|confirm|prompt))\s*\("
)
NATIVE_DIALOG_JSX_RE = re.compile(r"<dialog(?=[\s/>])")
RAW_SELECT_JSX_RE = re.compile(r"<select(?=[\s/>])")
RAW_TEXTAREA_JSX_RE = re.compile(r"<textarea(?=[\s/>])")
RAW_INPUT_JSX_RE = re.compile(r"<input(?=[\s/>])")
NATIVE_DIALOG_HTML_RE = re.compile(r"<dialog(?=[\s/>])", re.IGNORECASE)
RAW_SELECT_HTML_RE = re.compile(r"<select(?=[\s/>])", re.IGNORECASE)
RAW_TEXTAREA_HTML_RE = re.compile(r"<textarea(?=[\s/>])", re.IGNORECASE)
RAW_INPUT_HTML_RE = re.compile(r"<input(?=[\s/>])", re.IGNORECASE)
ALLOWED_RAW_INPUT_TYPE_RE = re.compile(
    r"""(?<![\w:-])type\s*=\s*(?:["'](?:file|range|hidden)["']|\{\s*["'](?:file|range|hidden)["']\s*\}|(?:file|range|hidden)(?=[\s/>]))""",
    re.IGNORECASE,
)

CORE_PROTECTED_TOKENS = frozenset(
    {
        "--background",
        "--background-panel",
        "--card",
        "--popover",
        "--border-1",
        "--border-2",
    }
)

APP_CONIC_GRADIENT_RE = re.compile(r"\b(?:repeating-)?conic-gradient\s*\(", re.IGNORECASE)
LINEAR_OR_RADIAL_GRADIENT_RE = re.compile(
    r"\b(?:repeating-)?(?:linear|radial)-gradient\s*\(",
    re.IGNORECASE,
)

DASHED_BORDER_TW_RE = re.compile(r"(?<![-\w])border-dashed\b")
DASHED_BORDER_INLINE_RE = re.compile(
    r"\bborder(?:-(?:top|right|bottom|left))?\s*:[^;\n]*\bdashed\b"
    r"|\bborder-style\s*:\s*dashed\b",
    re.IGNORECASE,
)

MAGIC_Z_INDEX_TW_RE = re.compile(
    r"(?<![-\w])z-(?:\[(?:[5-9]\d|\d{3,})\]|(?:[5-9]\d|\d{3,})\b)"
)
MAGIC_Z_INDEX_JSX_RE = re.compile(
    r"""\bzIndex\s*[:=]\s*(?:(?:[5-9]\d|\d{3,})\b|['"](?:[5-9]\d|\d{3,})['"])"""
)
MAGIC_Z_INDEX_CSS_VAL_RE = re.compile(r"^\s*(?:[5-9]\d|\d{3,})(?:\s*!important)?\s*$", re.IGNORECASE)

URL_FRAGMENT_RE = re.compile(r"""\burl\s*\(\s*['"]?#[a-zA-Z0-9_-]+['"]?\s*\)""", re.IGNORECASE)
HREF_FRAGMENT_RE = re.compile(
    r"""\b(?:href|xlinkHref|xlink:href)\s*=\s*['"]#[a-zA-Z0-9_-]+['"]""",
    re.IGNORECASE,
)
CSS_VAR_CALL_RE = re.compile(r"\bvar\s*\([^()]*\)", re.IGNORECASE)
CSS_NAMED_COLOR_RE = re.compile(
    r"\b(?:"
    r"aliceblue|antiquewhite|aqua|aquamarine|azure|beige|bisque|black|blanchedalmond|blue|"
    r"blueviolet|brown|burlywood|cadetblue|chartreuse|chocolate|coral|cornflowerblue|cornsilk|"
    r"crimson|cyan|darkblue|darkcyan|darkgoldenrod|darkgray|darkgreen|darkgrey|darkkhaki|"
    r"darkmagenta|darkolivegreen|darkorange|darkorchid|darkred|darksalmon|darkseagreen|"
    r"darkslateblue|darkslategray|darkslategrey|darkturquoise|darkviolet|deeppink|deepskyblue|"
    r"dimgray|dimgrey|dodgerblue|firebrick|floralwhite|forestgreen|fuchsia|gainsboro|"
    r"ghostwhite|gold|goldenrod|gray|green|greenyellow|grey|honeydew|hotpink|indianred|indigo|"
    r"ivory|khaki|lavender|lavenderblush|lawngreen|lemonchiffon|lightblue|lightcoral|"
    r"lightcyan|lightgoldenrodyellow|lightgray|lightgreen|lightgrey|lightpink|lightsalmon|"
    r"lightseagreen|lightskyblue|lightslategray|lightslategrey|lightsteelblue|lightyellow|"
    r"lime|limegreen|linen|magenta|maroon|mediumaquamarine|mediumblue|mediumorchid|"
    r"mediumpurple|mediumseagreen|mediumslateblue|mediumspringgreen|mediumturquoise|"
    r"mediumvioletred|midnightblue|mintcream|mistyrose|moccasin|navajowhite|navy|oldlace|"
    r"olive|olivedrab|orange|orangered|orchid|palegoldenrod|palegreen|paleturquoise|"
    r"palevioletred|papayawhip|peachpuff|peru|pink|plum|powderblue|purple|rebeccapurple|red|"
    r"rosybrown|royalblue|saddlebrown|salmon|sandybrown|seagreen|seashell|sienna|silver|"
    r"skyblue|slateblue|slategray|slategrey|snow|springgreen|steelblue|tan|teal|thistle|"
    r"tomato|turquoise|violet|wheat|white|whitesmoke|yellow|yellowgreen"
    r")\b",
    re.IGNORECASE,
)

HTML_STYLE_BLOCK_RE = re.compile(r"<style\b[^>]*>(.*?)</style>", re.IGNORECASE | re.DOTALL)
HTML_SCRIPT_BLOCK_RE = re.compile(r"<script\b[^>]*>(.*?)</script>", re.IGNORECASE | re.DOTALL)
HTML_STYLE_ATTR_RE = re.compile(
    r"""(?<![\w:-])style\s*=\s*(?:"([^"]*)"|'([^']*)')""",
    re.IGNORECASE | re.DOTALL,
)
HTML_COLOR_ATTR_RE = re.compile(
    r"""(?<![\w:-])(?:fill|stroke|stop-color|color|bgcolor|flood-color|lighting-color)\s*=\s*(?:"([^"]*)"|'([^']*)')""",
    re.IGNORECASE,
)

RELEASE_RULE_DESCRIPTIONS = {
    "rogue-ui-dependency": "declare UI/icon packages inside @dokod/ui-system only; do not add third-party UI/icon libraries to apps or other packages",
    "rogue-ui-import": "import UI primitives and icons from @dokod/ui-system/* instead of lucide-react, radix-ui, sonner, vaul, or other third-party UI libraries",
    "tailwind-raw-palette": "use @dokod/ui-system semantic tokens (var(--...)) instead of raw Tailwind color palette classes (e.g. bg-blue-500, text-slate-600)",
    "tailwind-arbitrary-color": "use @dokod/ui-system semantic tokens instead of Tailwind arbitrary raw colors/hardcoded gradients (e.g. bg-[#...])",
    "native-browser-dialog": "use ConfirmationDialog, Dialog, or toast from @dokod/ui-system (or Workbench shared ConfirmPopover) instead of window.alert/confirm/prompt or raw <dialog>",
    "raw-form-control": "use Select, Combobox, Input, SearchInput, Textarea, Checkbox, or Switch from @dokod/ui-system instead of raw <select>/<input>/<textarea>",
    "core-token-override": "do not re-declare core surface/hairline tokens (--background, --background-panel, --card, --popover, --border-1, --border-2) in app CSS",
    "app-conic-gradient": "do not use conic-gradient() rim-sweep/glow animations in product apps",
    "dashed-border": "do not use dashed wireframe borders/empty states; use solid-hairline Empty (variant='boxed') or Card from @dokod/ui-system",
    "inline-style-hardcoded-visual": "do not hardcode raw colors or non-token CSS gradients inside inline styles; use @dokod/ui-system tokens and primitives",
    "magic-z-index": "use global --z-* tokens from theme.css instead of hardcoded high z-index (>= 50)",
    "app-raw-color": "consume theme.css semantic variables instead of hardcoding #hex/rgb()/rgba()/hsl() literals in product apps",
    "landing-middle-dot": "do not use middle dot U+00B7 separators in Landing copy, HTML, or CSS; use layout gap, spaces, or dashes",
}

ZERO_TOLERANCE_RELEASE_RULES = frozenset(
    {
        "rogue-ui-dependency",
        "rogue-ui-import",
        "tailwind-raw-palette",
        "native-browser-dialog",
        "landing-middle-dot",
    }
)

VALID_RELEASE_RULES = set(RELEASE_RULE_DESCRIPTIONS.keys())


class AllowlistEntry(NamedTuple):
    max_count: int
    kind: str  # "debt" | "allowed"
    detail: str


def iter_files(root: pathlib.Path, exts: set[str]):
    if not root.exists():
        return
    for dirpath, dirnames, filenames in os.walk(root):
        dirnames[:] = sorted(d for d in dirnames if d not in SKIP_DIRS)
        base = pathlib.Path(dirpath)
        for name in sorted(filenames):
            path = base / name
            if path.suffix in exts:
                yield path


def rel(path: pathlib.Path, repo_root: pathlib.Path) -> str:
    return path.relative_to(repo_root).as_posix()


def is_test_file(path: pathlib.Path) -> bool:
    name = path.name
    return ".test." in name or ".spec." in name


def is_generated_file(path: pathlib.Path) -> bool:
    return ".generated." in path.name


def is_locale_copy_file(path: pathlib.Path) -> bool:
    return "locales" in path.parts and path.suffix == ".ts"


def strip_line_comment(line: str) -> str:
    stripped = line.strip()
    if stripped.startswith("//") or stripped.startswith("*") or stripped.startswith("/*"):
        return ""
    return line


def _blank_span(segment: str) -> str:
    if "\n" not in segment:
        return " " * len(segment)
    return "\n".join(" " * len(part) for part in segment.split("\n"))


CSS_STRING_OR_COMMENT_RE = re.compile(
    r"""(?:'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*")|/\*[\s\S]*?\*/"""
)
JS_SIMPLE_TOKEN_RE = re.compile(
    r"""'(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"|`(?:\\.|[^`\\$])*`|//[^\n]*|/\*[\s\S]*?\*/"""
)
HTML_COMMENT_RE = re.compile(r"<!--[\s\S]*?-->")


def strip_css_comments(text: str) -> str:
    """Remove CSS /* ... */ comments while preserving line numbers and strings."""
    if "/*" not in text:
        return text
    return CSS_STRING_OR_COMMENT_RE.sub(
        lambda m: _blank_span(m.group(0)) if m.group(0).startswith("/*") else m.group(0),
        text,
    )


def strip_html_comments(text: str) -> str:
    """Remove HTML <!-- ... --> comments while preserving line numbers."""
    if "<!--" not in text:
        return text
    return HTML_COMMENT_RE.sub(lambda m: _blank_span(m.group(0)), text)


JS_SPECIAL_CHAR_RE = re.compile(r"""[/'\"`{}]""")
JS_TEMPLATE_STOP_RE = re.compile(r"""[\\`$]""")
JS_QUOTE_STOP_RE = {"'": re.compile(r"[\\']"), '"': re.compile(r'[\\"]')}


def _strip_js_impl(text: str, blank_strings: bool) -> str:
    """Strip JS/TS comments (and optionally string literal bodies) while preserving newlines."""
    if not blank_strings:
        if "//" not in text and "/*" not in text:
            return text
        if "${" not in text:
            return JS_SIMPLE_TOKEN_RE.sub(
                lambda m: _blank_span(m.group(0))
                if m.group(0).startswith(("//", "/*"))
                else m.group(0),
                text,
            )
    elif "${" not in text:
        return JS_SIMPLE_TOKEN_RE.sub(lambda m: _blank_span(m.group(0)), text)

    out: list[str] = []
    n = len(text)
    i = 0
    template_expr_braces: list[int] = []
    in_template = False

    while i < n:
        if in_template:
            start = i
            while i < n:
                m = JS_TEMPLATE_STOP_RE.search(text, i)
                if m is None:
                    i = n
                    break
                c = m.group(0)
                pos = m.start()
                if c == "\\":
                    i = pos + 2
                    continue
                if c == "`":
                    seg = text[start:pos]
                    out.append(_blank_span(seg) if blank_strings else seg)
                    out.append("`" if not blank_strings else " ")
                    i = pos + 1
                    in_template = False
                    break
                if pos + 1 < n and text[pos + 1] == "{":
                    seg = text[start:pos]
                    out.append(_blank_span(seg) if blank_strings else seg)
                    out.append("${" if not blank_strings else "  ")
                    i = pos + 2
                    in_template = False
                    template_expr_braces.append(0)
                    break
                i = pos + 1
            else:
                seg = text[start:n]
                out.append(_blank_span(seg) if blank_strings else seg)
            if in_template and i >= n:
                seg = text[start:n]
                out.append(_blank_span(seg) if blank_strings else seg)
            continue

        m = JS_SPECIAL_CHAR_RE.search(text, i)
        if m is None:
            out.append(text[i:])
            break
        pos = m.start()
        if pos > i:
            out.append(text[i:pos])
        ch = m.group(0)
        i = pos

        if ch == "/" and i + 1 < n:
            nxt = text[i + 1]
            if nxt == "/":
                nl = text.find("\n", i + 2)
                stop = n if nl < 0 else nl
                out.append(" " * (stop - i))
                i = stop
                continue
            if nxt == "*":
                end = text.find("*/", i + 2)
                stop = n if end < 0 else end + 2
                out.append(_blank_span(text[i:stop]))
                i = stop
                continue
            out.append("/")
            i += 1
            continue

        if ch in ("'", '"'):
            qre = JS_QUOTE_STOP_RE[ch]
            start = i
            i += 1
            while i < n:
                qm = qre.search(text, i)
                if qm is None:
                    i = n
                    break
                if qm.group(0) == "\\":
                    i = qm.start() + 2
                    continue
                i = qm.start() + 1
                break
            seg = text[start:i]
            out.append(_blank_span(seg) if blank_strings else seg)
            continue

        if ch == "`":
            out.append("`" if not blank_strings else " ")
            i += 1
            in_template = True
            continue

        if template_expr_braces:
            if ch == "{":
                template_expr_braces[-1] += 1
            elif ch == "}":
                if template_expr_braces[-1] == 0:
                    template_expr_braces.pop()
                    out.append("}" if not blank_strings else " ")
                    i += 1
                    in_template = True
                    continue
                template_expr_braces[-1] -= 1

        out.append(ch)
        i += 1

    return "".join(out)


def strip_js_comments(text: str) -> str:
    return _strip_js_impl(text, blank_strings=False)


def strip_js_comments_and_strings(text: str) -> str:
    return _strip_js_impl(text, blank_strings=True)


def blank_non_color_hashes(text: str) -> str:
    """Blank out SVG/CSS url(#id) and href="#id" references before hex color scanning."""
    if "#" not in text:
        return text
    cleaned = URL_FRAGMENT_RE.sub(lambda m: _blank_span(m.group(0)), text)
    cleaned = HREF_FRAGMENT_RE.sub(lambda m: _blank_span(m.group(0)), cleaned)
    return cleaned


def extract_parenthesized(text: str, open_paren_idx: int) -> tuple[str, int]:
    """Return (inner_text, end_index_after_close_paren) for '(' at open_paren_idx."""
    n = len(text)
    depth = 0
    i = open_paren_idx
    while i < n:
        ch = text[i]
        if ch in ("'", '"'):
            quote = ch
            i += 1
            while i < n:
                if text[i] == "\\":
                    i += 2
                    continue
                if text[i] == quote:
                    i += 1
                    break
                i += 1
            continue
        if ch == "(":
            depth += 1
        elif ch == ")":
            depth -= 1
            if depth == 0:
                return text[open_paren_idx + 1 : i], i + 1
        i += 1
    return text[open_paren_idx + 1 :], n


def _strip_css_vars(expr: str) -> str:
    prev = expr
    for _ in range(5):
        nxt = CSS_VAR_CALL_RE.sub(" ", prev)
        if nxt == prev:
            break
        prev = nxt
    return prev


def is_hardcoded_gradient(gradient_prefix: str, inner_args: str) -> bool:
    """Return True if a CSS gradient uses conic-gradient or non-token hardcoded colors."""
    if "conic" in gradient_prefix.lower():
        return True
    cleaned = blank_non_color_hashes(inner_args)
    if APP_CSS_RAW_COLOR_RE.search(cleaned) or EXTENDED_RAW_COLOR_FUNC_RE.search(cleaned):
        return True
    without_vars = _strip_css_vars(cleaned)
    if CSS_NAMED_COLOR_RE.search(without_vars):
        return True
    return False


def find_hardcoded_visual_token(expr: str) -> str | None:
    """Return a sample token if an inline style or Tailwind arbitrary expression has raw visuals."""
    cleaned = blank_non_color_hashes(expr)
    m_conic = APP_CONIC_GRADIENT_RE.search(cleaned)
    if m_conic:
        return m_conic.group(0).strip()
    m_raw = APP_SCRIPT_RAW_COLOR_RE.search(cleaned)
    if m_raw:
        return m_raw.group(0).strip()
    m_ext = EXTENDED_RAW_COLOR_FUNC_RE.search(cleaned)
    if m_ext:
        return m_ext.group(0).strip()
    for m_grad in LINEAR_OR_RADIAL_GRADIENT_RE.finditer(cleaned):
        open_paren = m_grad.end() - 1
        inner, _ = extract_parenthesized(cleaned, open_paren)
        if is_hardcoded_gradient(m_grad.group(0), inner):
            return f"{m_grad.group(0)}{inner[:48]})"
    return None


def iter_css_declarations(css_text: str, initial_brace_depth: int = 0):
    """Yield (prop_name, value_text, prop_line_no, val_line_no) from comment-stripped CSS."""
    n = len(css_text)
    i = 0
    brace_depth = initial_brace_depth
    paren_depth = 0
    stmt_start = 0
    stmt_start_line = 1
    cur_line = 1

    def emit_statement(end_pos: int):
        stmt = css_text[stmt_start:end_pos]
        if ":" not in stmt:
            return None
        colon_offset = stmt.find(":")
        prop_raw = stmt[:colon_offset]
        val_raw = stmt[colon_offset + 1 :]
        prop = prop_raw.strip()
        if not prop or not CSS_PROP_NAME_RE.match(prop):
            return None
        leading_ws = len(prop_raw) - len(prop_raw.lstrip())
        prop_line = stmt_start_line + prop_raw[:leading_ws].count("\n")
        val_line = stmt_start_line + prop_raw.count("\n")
        return prop, val_raw, prop_line, val_line

    while i < n:
        ch = css_text[i]
        if ch == "\n":
            cur_line += 1
            i += 1
            continue
        if ch in ("'", '"'):
            quote = ch
            i += 1
            while i < n:
                c = css_text[i]
                if c == "\n":
                    cur_line += 1
                if c == "\\":
                    if i + 1 < n and css_text[i + 1] == "\n":
                        cur_line += 1
                    i += 2
                    continue
                if c == quote:
                    i += 1
                    break
                i += 1
            continue
        if ch == "(":
            paren_depth += 1
        elif ch == ")" and paren_depth > 0:
            paren_depth -= 1
        elif paren_depth == 0:
            if ch == "{":
                brace_depth += 1
                stmt_start = i + 1
                stmt_start_line = cur_line
            elif ch == "}":
                if brace_depth >= 1:
                    item = emit_statement(i)
                    if item is not None:
                        yield item
                if brace_depth > initial_brace_depth:
                    brace_depth -= 1
                stmt_start = i + 1
                stmt_start_line = cur_line
            elif ch == ";":
                if brace_depth >= 1:
                    item = emit_statement(i)
                    if item is not None:
                        yield item
                stmt_start = i + 1
                stmt_start_line = cur_line
        i += 1

    if initial_brace_depth >= 1 and stmt_start < n:
        item = emit_statement(n)
        if item is not None:
            yield item


def iter_jsx_inline_styles(text: str):
    """Yield (line_no, style_object_body) for JSX `style={{ ... }}` attributes."""
    pattern = re.compile(r"(?<![\w:-])style\s*=\s*\{\{")
    n = len(text)
    for m in pattern.finditer(text):
        line_no = text.count("\n", 0, m.start()) + 1
        i = m.end()
        depth = 2
        while i < n and depth > 0:
            c = text[i]
            if c in ("'", '"', "`"):
                quote = c
                i += 1
                while i < n:
                    if text[i] == "\\":
                        i += 2
                        continue
                    if text[i] == quote:
                        i += 1
                        break
                    i += 1
                continue
            if c == "{":
                depth += 1
            elif c == "}":
                depth -= 1
            i += 1
        body = text[m.end() : max(m.end(), i - 2)]
        yield line_no, body


def iter_js_string_segments(text: str):
    """Yield (start_offset, raw_segment) for JS/TS string and template literal text segments."""
    n = len(text)
    i = 0
    template_expr_braces: list[int] = []
    in_template = False

    while i < n:
        if in_template:
            start = i
            while i < n:
                c = text[i]
                if c == "\\":
                    i += 2
                    continue
                if c == "`":
                    if i > start:
                        yield start, text[start:i]
                    i += 1
                    in_template = False
                    break
                if c == "$" and i + 1 < n and text[i + 1] == "{":
                    if i > start:
                        yield start, text[start:i]
                    i += 2
                    in_template = False
                    template_expr_braces.append(0)
                    break
                i += 1
            else:
                if i > start:
                    yield start, text[start:i]
            continue

        ch = text[i]
        if ch in ("'", '"'):
            quote = ch
            start = i + 1
            i += 1
            while i < n:
                if text[i] == "\\":
                    i += 2
                    continue
                if text[i] == quote:
                    if i > start:
                        yield start, text[start:i]
                    i += 1
                    break
                i += 1
            continue
        if ch == "`":
            i += 1
            in_template = True
            continue
        if template_expr_braces:
            if ch == "{":
                template_expr_braces[-1] += 1
            elif ch == "}":
                if template_expr_braces[-1] == 0:
                    template_expr_braces.pop()
                    i += 1
                    in_template = True
                    continue
                template_expr_braces[-1] -= 1
        i += 1


def iter_html_opening_tags(html_text: str, tag_start_re: re.Pattern[str], base_line: int = 1):
    """Yield (line_no, tag_slice) for HTML opening tags (skipping <script>/<style> bodies)."""
    cleaned = HTML_STYLE_BLOCK_RE.sub(lambda m: _blank_span(m.group(0)), html_text)
    cleaned = HTML_SCRIPT_BLOCK_RE.sub(lambda m: _blank_span(m.group(0)), cleaned)
    n = len(cleaned)
    i = 0
    while i < n:
        if cleaned[i] == "<":
            match = tag_start_re.match(cleaned, i)
            if match:
                start = i
                line_no = base_line + cleaned.count("\n", 0, start)
                i = match.end()
                while i < n:
                    c = cleaned[i]
                    if c in ("'", '"'):
                        quote = c
                        i += 1
                        while i < n and cleaned[i] != quote:
                            i += 1
                        if i < n:
                            i += 1
                        continue
                    if c == ">":
                        i += 1
                        yield line_no, cleaned[start:i]
                        break
                    i += 1
                continue
        i += 1


def check_no_deep_imports(repo_root: pathlib.Path, errors: list[str]) -> None:
    web_root = repo_root / "web"
    for path in iter_files(web_root, {".ts", ".tsx", ".js", ".mjs", ".css"}):
        text = path.read_text(encoding="utf-8", errors="ignore")
        if DEEP_IMPORT_RE.search(text):
            errors.append(
                f"[deep-import] {rel(path, repo_root)} imports internal @dokod/ui-system/src/* path; use declared package exports"
            )


def check_no_raw_colors_in_ui_components(repo_root: pathlib.Path, errors: list[str]) -> None:
    ui_system_root = repo_root / "web" / "packages" / "ui-system"
    roots = [
        ui_system_root / "src" / "components",
        ui_system_root / "src" / "expressive",
    ]
    for components_root in roots:
        for path in iter_files(components_root, {".ts", ".tsx", ".css"}):
            r = rel(path, repo_root)
            if r in RAW_COLOR_ALLOWLIST:
                continue
            text = path.read_text(encoding="utf-8", errors="ignore")
            for idx, line in enumerate(text.splitlines(), start=1):
                if not strip_line_comment(line):
                    continue
                if RAW_COLOR_RE.search(line):
                    errors.append(
                        f"[raw-color] {r}:{idx} contains raw color literal inside @dokod/ui-system components/expressive"
                    )


def check_workbench_styles_no_raw_hex(repo_root: pathlib.Path, errors: list[str]) -> None:
    workbench_styles = repo_root / "web" / "apps" / "workbench" / "src" / "styles.css"
    if not workbench_styles.exists():
        return
    text = strip_css_comments(workbench_styles.read_text(encoding="utf-8", errors="ignore"))
    hex_re = re.compile(r"#[0-9a-fA-F]{3,8}\b")
    for _, val_raw, _, val_line in iter_css_declarations(text):
        val_clean = blank_non_color_hashes(val_raw)
        if hex_re.search(val_clean):
            errors.append(
                f"[app-palette-leak] {rel(workbench_styles, repo_root)}:{val_line} defines raw hex; place semantic tokens in theme.css"
            )


def extract_css_block(text: str, marker: str) -> str:
    start = text.find(marker)
    if start < 0:
        return ""
    brace = text.find("{", start)
    if brace < 0:
        return ""
    depth = 0
    for i in range(brace, len(text)):
        ch = text[i]
        if ch == "{":
            depth += 1
        elif ch == "}":
            depth -= 1
            if depth == 0:
                return text[brace + 1 : i]
    return ""


def check_theme_dark_symmetry(repo_root: pathlib.Path, errors: list[str]) -> None:
    theme_css = repo_root / "web" / "packages" / "ui-system" / "src" / "styles" / "theme.css"
    if not theme_css.exists():
        errors.append(f"[theme-sync] missing {rel(theme_css, repo_root)}")
        return
    text = theme_css.read_text(encoding="utf-8")
    explicit_dark = extract_css_block(text, ':root[data-theme="dark"]')
    media_dark = extract_css_block(text, "@media (prefers-color-scheme: dark)")
    if not explicit_dark or not media_dark:
        errors.append("[theme-sync] could not locate explicit dark or system dark block in theme.css")
        return
    explicit_vars = set(CSS_VAR_DECL_RE.findall(explicit_dark))
    media_vars = set(CSS_VAR_DECL_RE.findall(media_dark))
    only_explicit = sorted(explicit_vars - media_vars)
    only_media = sorted(media_vars - explicit_vars)
    if only_explicit:
        errors.append(
            f"[theme-sync] variables in :root[data-theme='dark'] missing from prefers-color-scheme dark: {', '.join(only_explicit[:10])}"
        )
    if only_media:
        errors.append(
            f"[theme-sync] variables in prefers-color-scheme dark missing from :root[data-theme='dark']: {', '.join(only_media[:10])}"
        )


def iter_jsx_opening_tags(text: str, tag_start_re: re.Pattern[str]):
    """Yield (line_no, tag_slice) for opening JSX tags matching tag_start_re."""
    n = len(text)
    i = 0
    while i < n:
        ch = text[i]
        if ch == "/" and i + 1 < n:
            nxt = text[i + 1]
            if nxt == "/":
                nl = text.find("\n", i + 2)
                i = n if nl < 0 else nl + 1
                continue
            if nxt == "*":
                end = text.find("*/", i + 2)
                i = n if end < 0 else end + 2
                continue
        if ch in ("'", '"', "`"):
            quote = ch
            i += 1
            while i < n:
                if text[i] == "\\":
                    i += 2
                    continue
                if text[i] == quote:
                    i += 1
                    break
                i += 1
            continue
        if ch == "<":
            match = tag_start_re.match(text, i)
            if match:
                start = i
                line_no = text.count("\n", 0, start) + 1
                i = match.end()
                brace_depth = 0
                while i < n:
                    c = text[i]
                    if c == "/" and i + 1 < n:
                        nxt = text[i + 1]
                        if nxt == "/":
                            nl = text.find("\n", i + 2)
                            i = n if nl < 0 else nl + 1
                            continue
                        if nxt == "*":
                            end = text.find("*/", i + 2)
                            i = n if end < 0 else end + 2
                            continue
                    if c in ("'", '"', "`"):
                        quote = c
                        i += 1
                        while i < n:
                            if text[i] == "\\":
                                i += 2
                                continue
                            if text[i] == quote:
                                i += 1
                                break
                            i += 1
                        continue
                    if c == "{":
                        brace_depth += 1
                    elif c == "}" and brace_depth > 0:
                        brace_depth -= 1
                    elif c == ">" and brace_depth == 0:
                        i += 1
                        yield line_no, text[start:i]
                        break
                    i += 1
                continue
        i += 1


def check_no_middle_dot_in_ui_copy(repo_root: pathlib.Path, errors: list[str]) -> None:
    web_root = repo_root / "web"
    ui_system_root = web_root / "packages" / "ui-system"
    locales_root = web_root / "apps" / "workbench" / "src" / "i18n" / "locales"
    for path in iter_files(locales_root, {".ts"}):
        if path.name == "schema.ts" or is_test_file(path):
            continue
        text = path.read_text(encoding="utf-8", errors="ignore")
        for idx, line in enumerate(text.splitlines(), start=1):
            if not strip_line_comment(line):
                continue
            if "\u00b7" in line:
                errors.append(
                    f"[middle-dot] {rel(path, repo_root)}:{idx} contains forbidden middle dot U+00B7 in locale copy"
                )

    ui_roots = [
        ui_system_root / "src" / "components",
        ui_system_root / "src" / "expressive",
        web_root / "apps" / "workbench" / "src",
    ]
    for root in ui_roots:
        for path in iter_files(root, {".tsx", ".css"}):
            if is_test_file(path):
                continue
            text = path.read_text(encoding="utf-8", errors="ignore")
            is_css = path.suffix == ".css"
            for idx, line in enumerate(text.splitlines(), start=1):
                if "\u00b7" not in line or not strip_line_comment(line):
                    continue
                if is_css:
                    if CSS_CONTENT_MIDDLE_DOT_RE.search(line):
                        errors.append(
                            f"[middle-dot] {rel(path, repo_root)}:{idx} contains forbidden middle dot U+00B7 in CSS content"
                        )
                elif JSX_MIDDLE_DOT_TEXT_RE.search(line) or UI_SEPARATOR_MIDDLE_DOT_RE.search(line):
                    errors.append(
                        f"[middle-dot] {rel(path, repo_root)}:{idx} contains forbidden middle dot U+00B7 in UI copy"
                    )


def check_overlay_consistency(repo_root: pathlib.Path, errors: list[str]) -> None:
    workbench_src = repo_root / "web" / "apps" / "workbench" / "src"
    for path in iter_files(workbench_src, {".tsx"}):
        r = rel(path, repo_root)
        if r.endswith("UiShowcasePage.tsx") or is_test_file(path):
            continue
        text = path.read_text(encoding="utf-8", errors="ignore")
        if "withOverlay" not in text:
            continue
        for _, tag in iter_jsx_opening_tags(text, MODAL_TAG_START_RE):
            if WITH_OVERLAY_FALSE_RE.search(tag):
                errors.append(
                    f"[modal-scrim] {r} sets withOverlay={{false}} on a modal Dialog/ConfirmationDialog; modal overlays must keep the standard scrim"
                )
                break


def check_flat_international_tokens(repo_root: pathlib.Path, errors: list[str]) -> None:
    theme_css = repo_root / "web" / "packages" / "ui-system" / "src" / "styles" / "theme.css"
    if not theme_css.exists():
        return
    text = theme_css.read_text(encoding="utf-8")
    for token in FLAT_NONE_TOKENS:
        pattern = re.compile(rf"^\s*{re.escape(token)}\s*:\s*([^;]+);", re.MULTILINE)
        matches = pattern.findall(text)
        if not matches:
            errors.append(f"[flat-tokens] {rel(theme_css, repo_root)} missing expected token {token}")
            continue
        for value in matches:
            if value.strip() != "none":
                errors.append(
                    f"[flat-tokens] {rel(theme_css, repo_root)} sets {token}: {value.strip()!r}; must remain 'none' (no skeuomorphic bevel/sheen/cavity shadow)"
                )


def check_no_rim_sweep_animations(repo_root: pathlib.Path, errors: list[str]) -> None:
    ui_system_root = repo_root / "web" / "packages" / "ui-system"
    targets = [
        ui_system_root / "src" / "styles" / "expressive.css",
        *iter_files(ui_system_root / "src" / "expressive", {".ts", ".tsx", ".css"}),
    ]
    for path in targets:
        if not path.exists():
            continue
        text = path.read_text(encoding="utf-8", errors="ignore")
        if "conic-gradient(" in text:
            errors.append(
                f"[no-rim-sweep] {rel(path, repo_root)} uses forbidden conic-gradient border/rim sweep animation"
            )


def check_expressive_palette_and_bridge(repo_root: pathlib.Path, errors: list[str]) -> None:
    theme_css = repo_root / "web" / "packages" / "ui-system" / "src" / "styles" / "theme.css"
    if not theme_css.exists():
        return
    text = theme_css.read_text(encoding="utf-8")
    light_block = extract_css_block(text, ":root {")
    explicit_dark = extract_css_block(text, ':root[data-theme="dark"]')
    media_dark = extract_css_block(text, "@media (prefers-color-scheme: dark)")
    for block_name, block in (
        (":root", light_block),
        (':root[data-theme="dark"]', explicit_dark),
        ("@media (prefers-color-scheme: dark)", media_dark),
    ):
        declared = set(CSS_VAR_DECL_RE.findall(block))
        missing = [tok for tok in REQUIRED_EXPRESSIVE_AND_BRIDGE_TOKENS if tok not in declared]
        if missing:
            errors.append(
                f"[expressive-tokens] {rel(theme_css, repo_root)} {block_name} missing tokens: {', '.join(missing[:8])}"
            )


def run_base_checks(repo_root: pathlib.Path) -> list[str]:
    errors: list[str] = []
    check_no_deep_imports(repo_root, errors)
    check_no_raw_colors_in_ui_components(repo_root, errors)
    check_workbench_styles_no_raw_hex(repo_root, errors)
    check_theme_dark_symmetry(repo_root, errors)
    check_flat_international_tokens(repo_root, errors)
    check_expressive_palette_and_bridge(repo_root, errors)
    check_no_rim_sweep_animations(repo_root, errors)
    check_no_middle_dot_in_ui_copy(repo_root, errors)
    check_overlay_consistency(repo_root, errors)
    return errors


def _matches_forbidden_package(dep_name: str) -> bool:
    for forbidden in FORBIDDEN_UI_PACKAGES:
        if dep_name == forbidden or dep_name.startswith(forbidden + "/"):
            return True
    return False


def _extract_npm_alias_package(dep_spec: object) -> str | None:
    if not isinstance(dep_spec, str):
        return None
    spec = dep_spec.strip()
    if not spec.startswith("npm:"):
        return None
    target = spec[4:].strip()
    if not target:
        return None
    if target.startswith("@"):
        idx = target.find("@", 1)
        return target[:idx] if idx > 0 else target
    idx = target.find("@")
    return target[:idx] if idx > 0 else target


def _scan_css_declarations(
    css_text: str,
    path: pathlib.Path,
    record,
    base_line: int = 1,
    initial_brace_depth: int = 0,
    check_inline_visual: bool = False,
) -> None:
    """Scan comment-stripped CSS declarations for release guardrail violations."""
    for prop, val_raw, prop_line, val_line in iter_css_declarations(
        css_text, initial_brace_depth=initial_brace_depth
    ):
        abs_prop_line = base_line + prop_line - 1
        abs_val_line = base_line + val_line - 1
        prop_lower = prop.lower()

        if prop in CORE_PROTECTED_TOKENS:
            record("core-token-override", path, f"L{abs_prop_line}: {prop}:")

        val_clean = blank_non_color_hashes(val_raw)

        if "conic-gradient" in val_clean.lower():
            for m in APP_CONIC_GRADIENT_RE.finditer(val_clean):
                record("app-conic-gradient", path, f"L{abs_val_line}: {m.group(0).strip()}")

        if "dashed" in val_clean.lower() and (
            prop_lower == "border"
            or prop_lower == "border-style"
            or prop_lower.startswith("border-")
        ):
            if re.search(r"\bdashed\b", val_clean, re.IGNORECASE):
                record("dashed-border", path, f"L{abs_prop_line}: {prop}: {val_raw.strip()[:50]}")

        if prop_lower == "z-index" and MAGIC_Z_INDEX_CSS_VAL_RE.match(val_clean):
            record("magic-z-index", path, f"L{abs_prop_line}: z-index: {val_raw.strip()}")

        if "#" in val_clean or "rgb" in val_clean.lower() or "hsl" in val_clean.lower():
            for m in APP_CSS_RAW_COLOR_RE.finditer(val_clean):
                record("app-raw-color", path, f"L{abs_val_line}: {m.group(0)}")

        if check_inline_visual:
            hit = find_hardcoded_visual_token(val_raw)
            if hit:
                record(
                    "inline-style-hardcoded-visual",
                    path,
                    f"L{abs_prop_line}: {prop}: {hit}",
                )


def _scan_tailwind_arbitrary_classes(text: str, path: pathlib.Path, record, base_line: int = 1) -> None:
    if "-[" not in text:
        return
    for m in TAILWIND_ARBITRARY_CLASS_RE.finditer(text):
        # Tailwind encodes spaces inside arbitrary values as underscores `_`.
        expr = m.group(1).replace("_", " ")
        if find_hardcoded_visual_token(expr) is not None:
            line_no = base_line + text.count("\n", 0, m.start())
            record("tailwind-arbitrary-color", path, f"L{line_no}: {m.group(0)}")


def _scan_html_tags(
    html_text: str,
    path: pathlib.Path,
    record,
    base_line: int = 1,
) -> None:
    lower = html_text.lower()
    if "<dialog" in lower:
        for line_no, _ in iter_html_opening_tags(html_text, NATIVE_DIALOG_HTML_RE, base_line):
            record("native-browser-dialog", path, f"L{line_no}: <dialog>")
    if "<select" in lower:
        for line_no, _ in iter_html_opening_tags(html_text, RAW_SELECT_HTML_RE, base_line):
            record("raw-form-control", path, f"L{line_no}: <select>")
    if "<textarea" in lower:
        for line_no, _ in iter_html_opening_tags(html_text, RAW_TEXTAREA_HTML_RE, base_line):
            record("raw-form-control", path, f"L{line_no}: <textarea>")
    if "<input" in lower:
        for line_no, tag in iter_html_opening_tags(html_text, RAW_INPUT_HTML_RE, base_line):
            if not ALLOWED_RAW_INPUT_TYPE_RE.search(tag):
                record("raw-form-control", path, f"L{line_no}: <input>")


def scan_release_violations(
    repo_root: pathlib.Path,
) -> tuple[Counter[tuple[str, str]], dict[tuple[str, str], list[str]]]:
    """Scan product UI trees for anti-wild-UI release guardrail hits."""
    counts: Counter[tuple[str, str]] = Counter()
    samples: dict[tuple[str, str], list[str]] = {}

    def record(rule_id: str, path: pathlib.Path, detail: str, amount: int = 1) -> None:
        key = (rule_id, rel(path, repo_root))
        counts[key] += amount
        bucket = samples.setdefault(key, [])
        if len(bucket) < 3:
            bucket.append(detail)

    web_root = repo_root / "web"
    ui_system_dir = web_root / "packages" / "ui-system"

    # 1. Rogue UI/icon dependencies in package.json outside @dokod/ui-system
    for base in (web_root / "apps", web_root / "packages"):
        if not base.exists():
            continue
        for pkg_dir in sorted(base.iterdir()):
            if not pkg_dir.is_dir() or pkg_dir == ui_system_dir:
                continue
            pkg_json = pkg_dir / "package.json"
            if not pkg_json.is_file():
                continue
            try:
                data = json.loads(pkg_json.read_text(encoding="utf-8"))
            except json.JSONDecodeError:
                continue
            for section in (
                "dependencies",
                "devDependencies",
                "peerDependencies",
                "optionalDependencies",
            ):
                deps = data.get(section)
                if not isinstance(deps, dict):
                    continue
                for dep_name in sorted(deps.keys()):
                    dep_spec = deps[dep_name]
                    alias_target = _extract_npm_alias_package(dep_spec)
                    if _matches_forbidden_package(dep_name):
                        record("rogue-ui-dependency", pkg_json, f"{section}.{dep_name}")
                    elif alias_target and _matches_forbidden_package(alias_target):
                        record(
                            "rogue-ui-dependency",
                            pkg_json,
                            f"{section}.{dep_name} -> npm:{alias_target}",
                        )

    # 2. Rogue UI/icon imports & Tailwind raw palettes across all web apps/packages
    for base in (web_root / "apps", web_root / "packages"):
        if not base.exists():
            continue
        for pkg_dir in sorted(base.iterdir()):
            if not pkg_dir.is_dir():
                continue
            is_ui_system = pkg_dir == ui_system_dir
            src_dir = pkg_dir / "src"
            if not src_dir.exists():
                continue
            for path in iter_files(src_dir, {".ts", ".tsx", ".js", ".mjs", ".cjs", ".css", ".html"}):
                if is_test_file(path) or is_generated_file(path):
                    continue
                text = path.read_text(encoding="utf-8", errors="ignore")
                suffix = path.suffix
                check_import = (
                    not is_ui_system
                    and suffix in {".ts", ".tsx", ".js", ".mjs", ".cjs"}
                    and ROGUE_UI_IMPORT_RE.search(text) is not None
                )
                check_palette = "-" in text and TAILWIND_RAW_PALETTE_RE.search(text) is not None
                if not check_import and not check_palette:
                    continue

                if suffix == ".css":
                    code_text = strip_css_comments(text)
                elif suffix == ".html":
                    code_text = strip_html_comments(text)
                else:
                    code_text = strip_js_comments(text)

                if check_import:
                    for m in ROGUE_UI_IMPORT_RE.finditer(code_text):
                        line_no = code_text.count("\n", 0, m.start()) + 1
                        snippet = " ".join(m.group(0).split())
                        record("rogue-ui-import", path, f"L{line_no}: {snippet}")

                if check_palette:
                    for m in TAILWIND_RAW_PALETTE_RE.finditer(code_text):
                        line_no = code_text.count("\n", 0, m.start()) + 1
                        record("tailwind-raw-palette", path, f"L{line_no}: {m.group(0)}")

    # 3. Product app rules (workbench & landing)
    workbench_src = web_root / "apps" / "workbench" / "src"
    landing_src = web_root / "apps" / "landing" / "src"
    app_roots = [r for r in (workbench_src, landing_src) if r.exists()]

    for app_root in app_roots:
        is_workbench = app_root == workbench_src
        is_landing = app_root == landing_src

        for path in iter_files(app_root, {".ts", ".tsx", ".css", ".html"}):
            if is_test_file(path) or is_generated_file(path):
                continue
            text = path.read_text(encoding="utf-8", errors="ignore")
            suffix = path.suffix
            is_css = suffix == ".css"
            is_tsx = suffix == ".tsx"
            is_html = suffix == ".html"

            if is_css:
                css_clean = strip_css_comments(text)
                _scan_tailwind_arbitrary_classes(css_clean, path, record)
                _scan_css_declarations(css_clean, path, record)
                if is_landing and "\u00b7" in css_clean:
                    for idx, line in enumerate(css_clean.splitlines(), start=1):
                        if "\u00b7" in line:
                            record("landing-middle-dot", path, f"L{idx}: contains U+00B7")
                continue

            if is_html:
                html_clean = strip_html_comments(text)
                _scan_tailwind_arbitrary_classes(html_clean, path, record)

                if "dashed" in html_clean.lower():
                    for m in DASHED_BORDER_TW_RE.finditer(html_clean):
                        line_no = html_clean.count("\n", 0, m.start()) + 1
                        record("dashed-border", path, f"L{line_no}: {m.group(0)}")

                if "z-" in html_clean:
                    for m in MAGIC_Z_INDEX_TW_RE.finditer(html_clean):
                        line_no = html_clean.count("\n", 0, m.start()) + 1
                        record("magic-z-index", path, f"L{line_no}: {m.group(0)}")

                # Embedded <style> blocks
                for m_style in HTML_STYLE_BLOCK_RE.finditer(html_clean):
                    style_body = strip_css_comments(m_style.group(1))
                    base_line = html_clean.count("\n", 0, m_style.start(1)) + 1
                    _scan_css_declarations(style_body, path, record, base_line=base_line)

                # Embedded <script> blocks
                for m_script in HTML_SCRIPT_BLOCK_RE.finditer(html_clean):
                    script_raw = m_script.group(1)
                    script_base = html_clean.count("\n", 0, m_script.start(1)) + 1
                    script_no_comments = strip_js_comments(script_raw)
                    script_code_only = strip_js_comments_and_strings(script_raw)
                    if "import" in script_no_comments or "from" in script_no_comments or "require" in script_no_comments:
                        for m in ROGUE_UI_IMPORT_RE.finditer(script_no_comments):
                            line_no = script_base + script_no_comments.count("\n", 0, m.start())
                            record("rogue-ui-import", path, f"L{line_no}: {' '.join(m.group(0).split())}")
                    if any(k in script_code_only for k in ("alert", "confirm", "prompt")):
                        for m in NATIVE_BROWSER_CALL_RE.finditer(script_code_only):
                            line_no = script_base + script_code_only.count("\n", 0, m.start())
                            record("native-browser-dialog", path, f"L{line_no}: {m.group(0).strip()}")

                # HTML markup without <style>/<script> bodies
                markup_only = HTML_STYLE_BLOCK_RE.sub(lambda m: _blank_span(m.group(0)), html_clean)
                markup_only = HTML_SCRIPT_BLOCK_RE.sub(lambda m: _blank_span(m.group(0)), markup_only)

                # Inline style="..." attributes
                for m_attr in HTML_STYLE_ATTR_RE.finditer(markup_only):
                    style_val = m_attr.group(1) if m_attr.group(1) is not None else m_attr.group(2)
                    attr_line = markup_only.count("\n", 0, m_attr.start()) + 1
                    _scan_css_declarations(
                        style_val,
                        path,
                        record,
                        base_line=attr_line,
                        initial_brace_depth=1,
                        check_inline_visual=True,
                    )

                # Color attributes (fill/stroke/stop-color/color/bgcolor/...)
                for m_col in HTML_COLOR_ATTR_RE.finditer(markup_only):
                    col_val = m_col.group(1) if m_col.group(1) is not None else m_col.group(2)
                    col_clean = blank_non_color_hashes(col_val)
                    col_line = markup_only.count("\n", 0, m_col.start()) + 1
                    for m_c in APP_CSS_RAW_COLOR_RE.finditer(col_clean):
                        record("app-raw-color", path, f"L{col_line}: {m_c.group(0)}")

                # Opening tags (<dialog>, <select>, <textarea>, <input>)
                _scan_html_tags(html_clean, path, record)

                if is_landing and "\u00b7" in html_clean:
                    for idx, line in enumerate(html_clean.splitlines(), start=1):
                        if "\u00b7" in line:
                            record("landing-middle-dot", path, f"L{idx}: contains U+00B7")
                continue

            # TS / TSX files
            js_clean = strip_js_comments(text)

            _scan_tailwind_arbitrary_classes(js_clean, path, record)

            if "conic-gradient" in js_clean.lower():
                for m in APP_CONIC_GRADIENT_RE.finditer(js_clean):
                    line_no = js_clean.count("\n", 0, m.start()) + 1
                    record("app-conic-gradient", path, f"L{line_no}: {m.group(0).strip()}")

            if "dashed" in js_clean.lower():
                for m in DASHED_BORDER_TW_RE.finditer(js_clean):
                    line_no = js_clean.count("\n", 0, m.start()) + 1
                    record("dashed-border", path, f"L{line_no}: {m.group(0)}")
                for m in DASHED_BORDER_INLINE_RE.finditer(js_clean):
                    line_no = js_clean.count("\n", 0, m.start()) + 1
                    record("dashed-border", path, f"L{line_no}: {m.group(0).strip()}")

            if "z-" in js_clean:
                for m in MAGIC_Z_INDEX_TW_RE.finditer(js_clean):
                    line_no = js_clean.count("\n", 0, m.start()) + 1
                    record("magic-z-index", path, f"L{line_no}: {m.group(0)}")
            if "zIndex" in js_clean:
                for m in MAGIC_Z_INDEX_JSX_RE.finditer(js_clean):
                    line_no = js_clean.count("\n", 0, m.start()) + 1
                    record("magic-z-index", path, f"L{line_no}: {m.group(0).strip()}")

            if "alert" in js_clean or "confirm" in js_clean or "prompt" in js_clean:
                js_code_only = strip_js_comments_and_strings(text)
                for m in NATIVE_BROWSER_CALL_RE.finditer(js_code_only):
                    line_no = js_code_only.count("\n", 0, m.start()) + 1
                    record("native-browser-dialog", path, f"L{line_no}: {m.group(0).strip()}")

            if not is_locale_copy_file(path):
                color_text = blank_non_color_hashes(js_clean)
                if "#" in color_text or "rgb" in color_text or "hsl" in color_text:
                    for m in APP_SCRIPT_RAW_COLOR_RE.finditer(color_text):
                        line_no = color_text.count("\n", 0, m.start()) + 1
                        record("app-raw-color", path, f"L{line_no}: {m.group(0)}")

            if is_landing and "\u00b7" in js_clean:
                for idx, line in enumerate(js_clean.splitlines(), start=1):
                    if "\u00b7" in line:
                        record("landing-middle-dot", path, f"L{idx}: contains U+00B7")

            if is_tsx:
                if "style" in js_clean:
                    for line_no, body in iter_jsx_inline_styles(js_clean):
                        hit = find_hardcoded_visual_token(body)
                        if hit:
                            snippet = " ".join(body.split())[:80]
                            record(
                                "inline-style-hardcoded-visual",
                                path,
                                f"L{line_no}: {hit} in style={{{{{snippet}}}}}",
                            )

                if "<dialog" in js_clean:
                    for line_no, _ in iter_jsx_opening_tags(js_clean, NATIVE_DIALOG_JSX_RE):
                        record("native-browser-dialog", path, f"L{line_no}: <dialog>")

                if is_workbench or is_landing:
                    if "<select" in js_clean:
                        for line_no, _ in iter_jsx_opening_tags(js_clean, RAW_SELECT_JSX_RE):
                            record("raw-form-control", path, f"L{line_no}: <select>")
                    if "<textarea" in js_clean:
                        for line_no, _ in iter_jsx_opening_tags(js_clean, RAW_TEXTAREA_JSX_RE):
                            record("raw-form-control", path, f"L{line_no}: <textarea>")
                    if "<input" in js_clean:
                        for line_no, tag in iter_jsx_opening_tags(js_clean, RAW_INPUT_JSX_RE):
                            if not ALLOWED_RAW_INPUT_TYPE_RE.search(tag):
                                record("raw-form-control", path, f"L{line_no}: <input>")

            # Landing builds DOM markup inside TS template/string literals (no JSX).
            if is_landing and not is_locale_copy_file(path):
                if any(tok in js_clean.lower() for tok in ("<dialog", "<select", "<textarea", "<input", "style=")):
                    for seg_offset, seg_text in iter_js_string_segments(js_clean):
                        seg_base_line = js_clean.count("\n", 0, seg_offset) + 1
                        if "<" in seg_text:
                            _scan_html_tags(seg_text, path, record, base_line=seg_base_line)
                        if "style=" in seg_text.lower():
                            for m_attr in HTML_STYLE_ATTR_RE.finditer(seg_text):
                                style_val = (
                                    m_attr.group(1) if m_attr.group(1) is not None else m_attr.group(2)
                                )
                                attr_line = seg_base_line + seg_text.count("\n", 0, m_attr.start())
                                hit = find_hardcoded_visual_token(style_val)
                                if hit:
                                    record(
                                        "inline-style-hardcoded-visual",
                                        path,
                                        f"L{attr_line}: style=\"{hit}\"",
                                    )

    return +counts, samples


def parse_release_allowlist_text(
    text: str,
    source_name: str,
) -> tuple[dict[tuple[str, str], AllowlistEntry], list[str]]:
    """Parse `rule_id path max_count  # debt|allowed: reason` entries."""
    entries: dict[tuple[str, str], AllowlistEntry] = {}
    errors: list[str] = []

    for line_no, raw in enumerate(text.splitlines(), start=1):
        stripped = raw.strip()
        if not stripped or stripped.startswith("#"):
            continue
        if "#" not in stripped:
            errors.append(
                f"[allowlist] {source_name}:{line_no} missing '# debt|allowed: <reason>' comment"
            )
            continue
        body, comment = stripped.split("#", 1)
        reason = comment.strip()
        if reason.startswith("debt:"):
            kind = "debt"
            detail = reason[len("debt:") :].strip()
        elif reason.startswith("allowed:"):
            kind = "allowed"
            detail = reason[len("allowed:") :].strip()
        else:
            errors.append(
                f"[allowlist] {source_name}:{line_no} comment must start with 'debt:' or 'allowed:'"
            )
            continue

        if not detail or not re.search(r"[\w\u4e00-\u9fff]", detail):
            errors.append(
                f"[allowlist] {source_name}:{line_no} '{kind}:' entry must include a concrete non-empty reason"
            )
            continue

        parts = body.split()
        if len(parts) != 3:
            errors.append(
                f"[allowlist] {source_name}:{line_no} expected 'rule_id path max_count', got {body.strip()!r}"
            )
            continue
        rule_id, file_path, max_count_raw = parts
        if rule_id not in VALID_RELEASE_RULES:
            errors.append(
                f"[allowlist] {source_name}:{line_no} unknown release rule {rule_id!r}"
            )
            continue
        if rule_id in ZERO_TOLERANCE_RELEASE_RULES:
            errors.append(
                f"[allowlist] {source_name}:{line_no} zero-tolerance rule {rule_id!r} cannot be exempted in allowlist"
            )
            continue
        try:
            max_count = int(max_count_raw)
        except ValueError:
            errors.append(
                f"[allowlist] {source_name}:{line_no} invalid max_count {max_count_raw!r}"
            )
            continue
        if max_count <= 0:
            errors.append(
                f"[allowlist] {source_name}:{line_no} max_count must be > 0, got {max_count}"
            )
            continue
        key = (rule_id, file_path)
        if key in entries:
            errors.append(
                f"[allowlist] {source_name}:{line_no} duplicate entry for {rule_id} {file_path}"
            )
            continue
        entries[key] = AllowlistEntry(max_count=max_count, kind=kind, detail=detail)

    return entries, errors


def load_release_allowlist(
    allowlist_path: pathlib.Path,
) -> tuple[dict[tuple[str, str], AllowlistEntry], list[str]]:
    if not allowlist_path.exists():
        return {}, []
    return parse_release_allowlist_text(
        allowlist_path.read_text(encoding="utf-8"),
        allowlist_path.name,
    )


def load_baseline_from_git_ref(
    repo_root: pathlib.Path,
    allowlist_path: pathlib.Path,
    baseline_ref: str,
) -> tuple[dict[tuple[str, str], AllowlistEntry], str, list[str]]:
    """Read the baseline allowlist from a git ref for anti-inflation comparison."""
    try:
        allowlist_rel = allowlist_path.relative_to(repo_root).as_posix()
    except ValueError:
        return (
            {},
            baseline_ref,
            [f"[baseline] allowlist {allowlist_path} is outside repo root {repo_root}"],
        )

    verify = subprocess.run(
        ["git", "-C", str(repo_root), "rev-parse", "--verify", "--quiet", f"{baseline_ref}^{{commit}}"],
        capture_output=True,
        text=True,
        check=False,
    )
    if verify.returncode != 0:
        return {}, baseline_ref, [f"[baseline] invalid git ref {baseline_ref!r}"]

    commit = verify.stdout.strip()
    git = ["git", "-C", str(repo_root)]
    source_label = f"{baseline_ref}:{allowlist_rel}"
    show = subprocess.run(
        [*git, "show", f"{commit}:{allowlist_rel}"],
        capture_output=True,
        text=True,
        check=False,
    )
    if show.returncode == 0:
        entries, parse_errors = parse_release_allowlist_text(show.stdout, source_label)
        return entries, source_label, parse_errors

    listed = subprocess.run(
        [*git, "ls-tree", "-z", commit, "--", allowlist_rel],
        capture_output=True,
        check=False,
    )
    if listed.returncode != 0 or listed.stdout:
        return {}, source_label, [f"[baseline] could not read {allowlist_rel!r} from git ref {baseline_ref!r}"]

    # The first rollout has no checked-in allowlist to compare against. Measure
    # the committed Web sources, so initial debt cannot exceed existing hits.
    source_label = f"{baseline_ref}:web"
    try:
        with tempfile.TemporaryDirectory(prefix="dokod-ui-baseline-") as directory, tempfile.TemporaryFile() as archive:
            subprocess.run([*git, "archive", "--format=tar", commit, "--", "web"], stdout=archive, check=True)
            archive.seek(0)
            with tarfile.open(fileobj=archive, mode="r:") as tar:
                tar.extractall(directory, filter="data")
            counts, _ = scan_release_violations(pathlib.Path(directory))
    except (OSError, subprocess.CalledProcessError, tarfile.TarError) as exc:
        return {}, source_label, [f"[baseline] could not scan {source_label}: {exc}"]
    return {
        key: AllowlistEntry(count, "debt", "measured in committed Web sources")
        for key, count in counts.items()
    }, source_label, []


def compare_allowlist_against_baseline(
    current: dict[tuple[str, str], AllowlistEntry],
    baseline: dict[tuple[str, str], AllowlistEntry],
    baseline_source: str,
) -> list[str]:
    """Ensure `debt:` entries never add new keys, convert from `allowed:`, or raise caps."""
    errors: list[str] = []
    for key in sorted(current.keys()):
        cur = current[key]
        if cur.kind != "debt":
            continue
        rule_id, file_path = key
        base = baseline.get(key)
        if base is None:
            errors.append(
                f"[ratchet-inflation] cannot add new debt entry {rule_id} {file_path} "
                f"(max_count={cur.max_count}) compared to {baseline_source}; fix the UI violation instead of adding debt"
            )
        elif base.kind != "debt":
            errors.append(
                f"[ratchet-inflation] cannot convert {rule_id} {file_path} from '{base.kind}:' "
                f"to 'debt:' compared to {baseline_source}"
            )
        elif cur.max_count > base.max_count:
            errors.append(
                f"[ratchet-inflation] cannot raise debt cap for {rule_id} {file_path} "
                f"({base.max_count} -> {cur.max_count}) compared to {baseline_source}"
            )
    return errors


def evaluate_release_checks(
    repo_root: pathlib.Path,
    allowlist_path: pathlib.Path,
    strict_ratchet: bool = False,
    baseline_ref: str | None = None,
    baseline_allowlist: pathlib.Path | None = None,
) -> tuple[list[str], list[str], dict[str, int]]:
    """Run release-gate checks against the shrink-only baseline allowlist."""
    entries, parse_errors = load_release_allowlist(allowlist_path)
    if parse_errors:
        return parse_errors, [], {}

    inflation_errors: list[str] = []
    if baseline_ref is not None:
        base_entries, base_source, base_errors = load_baseline_from_git_ref(
            repo_root, allowlist_path, baseline_ref
        )
        if base_errors:
            return base_errors, [], {}
        inflation_errors = compare_allowlist_against_baseline(entries, base_entries, base_source)
    elif baseline_allowlist is not None:
        if not baseline_allowlist.exists():
            return [f"[baseline] baseline allowlist does not exist: {baseline_allowlist}"], [], {}
        base_entries, base_errors = load_release_allowlist(baseline_allowlist)
        if base_errors:
            return base_errors, [], {}
        inflation_errors = compare_allowlist_against_baseline(
            entries, base_entries, baseline_allowlist.name
        )

    counts, samples = scan_release_violations(repo_root)
    errors: list[str] = list(inflation_errors)
    notices: list[str] = []

    for key in sorted(counts.keys()):
        rule_id, file_path = key
        actual = counts[key]
        allowed_entry = entries.get(key)
        sample_text = "; ".join(samples.get(key, []))
        guidance = RELEASE_RULE_DESCRIPTIONS[rule_id]
        if allowed_entry is None:
            errors.append(
                f"[{rule_id}] {file_path} has {actual} unregistered violation(s) ({sample_text}) — {guidance}"
            )
        else:
            if actual > allowed_entry.max_count:
                errors.append(
                    f"[{rule_id}] {file_path} exceeded ratchet baseline ({actual} > {allowed_entry.max_count}; {sample_text}) — {guidance}"
                )

    for key in sorted(entries.keys()):
        rule_id, file_path = key
        allowed_entry = entries[key]
        target = repo_root / file_path
        if not target.exists():
            errors.append(
                f"[allowlist-stale] {rule_id} {file_path} no longer exists; remove from {allowlist_path.name}"
            )
            continue
        actual = counts.get(key, 0)
        if actual < allowed_entry.max_count:
            msg = (
                f"[ratchet-tighten] {rule_id} {file_path} decreased from {allowed_entry.max_count} to {actual}; "
                f"lower or remove entry in {allowlist_path.name}"
            )
            if strict_ratchet:
                errors.append(msg)
            else:
                notices.append(msg)

    summary = {
        "total_hits": sum(counts.values()),
        "baseline_entries": len(entries),
        "rules_checked": len(VALID_RELEASE_RULES),
    }
    return errors, notices, summary


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Static guardrail checks for @dokod/ui-system and dokod frontend UI governance."
    )
    parser.add_argument(
        "--release",
        action="store_true",
        help="Run strict anti-wild-UI release gate checks with shrink-only baseline allowlist.",
    )
    parser.add_argument(
        "--strict-ratchet",
        action="store_true",
        help="With --release, also fail when actual hits drop below allowlist max_count.",
    )
    parser.add_argument(
        "--baseline-ref",
        type=str,
        default=None,
        help="With --release, compare current allowlist against <git-ref> and reject any new or raised debt: entries.",
    )
    parser.add_argument(
        "--baseline-allowlist",
        type=pathlib.Path,
        default=None,
        help="With --release, compare current allowlist against a baseline allowlist file and reject any new or raised debt: entries.",
    )
    parser.add_argument(
        "--repo-root",
        type=pathlib.Path,
        default=REPO_ROOT,
        help=argparse.SUPPRESS,
    )
    parser.add_argument(
        "--allowlist",
        type=pathlib.Path,
        default=None,
        help=argparse.SUPPRESS,
    )
    parser.add_argument(
        "--print-baseline",
        action="store_true",
        help=argparse.SUPPRESS,
    )
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    if args.baseline_ref and args.baseline_allowlist:
        print("UI system release gate failed:", file=sys.stderr)
        print("  - [baseline] pass at most one of --baseline-ref or --baseline-allowlist", file=sys.stderr)
        return 1

    repo_root = args.repo_root.resolve()
    allowlist_path = (
        args.allowlist.resolve()
        if args.allowlist is not None
        else repo_root / DEFAULT_ALLOWLIST_REL
    )

    if args.print_baseline:
        counts, samples = scan_release_violations(repo_root)
        for (rule_id, file_path), count in sorted(counts.items()):
            sample = samples[(rule_id, file_path)][0] if samples.get((rule_id, file_path)) else ""
            print(f"{rule_id} {file_path} {count}  # debt: {sample}")
        return 0

    errors = run_base_checks(repo_root)
    notices: list[str] = []
    release_summary: dict[str, int] = {}

    if args.release:
        rel_errors, notices, release_summary = evaluate_release_checks(
            repo_root,
            allowlist_path,
            strict_ratchet=args.strict_ratchet,
            baseline_ref=args.baseline_ref,
            baseline_allowlist=(
                args.baseline_allowlist.resolve() if args.baseline_allowlist is not None else None
            ),
        )
        errors.extend(rel_errors)

    if errors:
        header = "UI system release gate failed:" if args.release else "UI system check failed:"
        print(header, file=sys.stderr)
        for err in errors:
            print(f"  - {err}", file=sys.stderr)
        return 1

    for note in notices:
        print(f"note: {note}")

    if args.release:
        print(
            f"check-web-ui-system (--release): OK "
            f"(base checks clean; {release_summary['rules_checked']} release guardrails verified, "
            f"{release_summary['baseline_entries']} audited ratchet entries, 0 unregistered wild-UI violations)"
        )
    else:
        print(
            "check-web-ui-system: OK (0 raw component/expressive colors, dark theme & Bencho bridge synced, 0 conic rim sweeps, flat foundation tokens clean, 0 middle dots)"
        )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
