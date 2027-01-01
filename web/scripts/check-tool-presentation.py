#!/usr/bin/env python3
"""Ensure frontend dokod built-in tool presentation stays aligned with contracts/server/builtin-tools.json."""

from __future__ import annotations

import json
import pathlib
import re
import sys

REPO_ROOT = pathlib.Path(__file__).resolve().parents[2]
BUILTIN_TOOLS_FILE = REPO_ROOT / "contracts" / "server" / "builtin-tools.json"
PRESENTATION_FILE = (
    REPO_ROOT
    / "web"
    / "apps"
    / "workbench"
    / "src"
    / "shared"
    / "chat"
    / "toolPresentation.ts"
)


def load_catalog() -> tuple[set[str], set[str]]:
    data = json.loads(BUILTIN_TOOLS_FILE.read_text(encoding="utf-8"))
    return set(data["domains"]), set(data["tools"])


def extract_block(source: str, marker: str, open_ch: str, close_ch: str) -> str:
    idx = source.find(marker)
    if idx < 0:
        raise RuntimeError(f"Missing marker {marker!r} in {PRESENTATION_FILE}")
    start = source.find(open_ch, idx + len(marker))
    if start < 0:
        raise RuntimeError(f"Missing {open_ch!r} after {marker!r}")
    depth = 0
    for pos in range(start, len(source)):
        ch = source[pos]
        if ch == open_ch:
            depth += 1
        elif ch == close_ch:
            depth -= 1
            if depth == 0:
                return source[start + 1 : pos]
    raise RuntimeError(f"Unclosed block for {marker!r}")


def load_presentation() -> tuple[set[str], set[str]]:
    source = PRESENTATION_FILE.read_text(encoding="utf-8")
    domains_block = extract_block(source, "BUILTIN_DOKOD_DOMAINS =", "[", "]")
    domains = set(re.findall(r'"([a-z0-9_]+)"', domains_block))

    registry_block = extract_block(
        source, "DOKOD_BUILTIN_TOOL_REGISTRY", "{", "}"
    )
    # Match top-level keys (2-space indented identifier before ':').
    tools = set(re.findall(r"(?m)^  ([a-z][a-z0-9_]*)\s*:", registry_block))
    return domains, tools


def main() -> int:
    catalog_domains, catalog_tools = load_catalog()
    ui_domains, ui_tools = load_presentation()

    errors: list[str] = []
    missing_domains = sorted(catalog_domains - ui_domains)
    stale_domains = sorted(ui_domains - catalog_domains)
    missing_tools = sorted(catalog_tools - ui_tools)
    stale_tools = sorted(ui_tools - catalog_tools)

    if missing_domains:
        errors.append(
            f"Missing built-in dokod domains in toolPresentation.ts: {', '.join(missing_domains)}"
        )
    if stale_domains:
        errors.append(
            f"Stale built-in dokod domains in toolPresentation.ts: {', '.join(stale_domains)}"
        )
    if missing_tools:
        errors.append(
            f"Missing built-in dokod tools in DOKOD_BUILTIN_TOOL_REGISTRY: {', '.join(missing_tools)}"
        )
    if stale_tools:
        errors.append(
            f"Stale built-in dokod tools in DOKOD_BUILTIN_TOOL_REGISTRY: {', '.join(stale_tools)}"
        )

    if errors:
        for err in errors:
            print(f"[tool-presentation] {err}", file=sys.stderr)
        return 1

    print(
        f"tool-presentation check passed ({len(ui_domains)} domains, {len(ui_tools)} tools)."
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
