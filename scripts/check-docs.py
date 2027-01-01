#!/usr/bin/env python3
"""Check repository Markdown relative links, heading anchors, and line-anchor syntax."""
from collections import defaultdict
from pathlib import Path
import re
import sys
from urllib.parse import unquote

root = Path(__file__).resolve().parents[1]

ignored_dirs = {
    ".git",
    "node_modules",
    "output",
    "dist",
    ".playwright-cli",
    ".venv",
}
# Nested git worktrees of other branches (Claude Code agent worktrees).
ignored_prefixes = (".claude/worktrees/",)

fence_open_re = re.compile(r"^[ \t]*(?:(`{3,})[^`\n]*$|(~{3,}).*$)")
inline_code_re = re.compile(r"(`+)([^`\n]+?)\1")
heading_re = re.compile(r"^ {0,3}#{1,6}[ \t]+(.+?)(?:[ \t]+#+)?[ \t]*$")
setext_underline_re = re.compile(r"^ {0,3}(?:=+|-+)[ \t]*$")
non_paragraph_re = re.compile(r"^ {0,3}(?:#{1,6}(?:[ \t]|$)|>|[-*+][ \t]|\d+[.)][ \t]|\||(?:[-*_][ \t]*){3,}$)")
html_anchor_re = re.compile(r"<a\s+[^>]*(?:id|name)=[\"']([^\"']+)[\"']", re.IGNORECASE)
link_re = re.compile(r"!?\[[^\]\n]*\]\(([^)\s]+)(?:\s+\"[^\"]*\")?\)")
scheme_re = re.compile(r"^[A-Za-z][A-Za-z0-9+.-]*:")
malformed_line_anchor_re = re.compile(r"\.[A-Za-z0-9]+-L\d+(?:-L?\d+)?$")
line_anchor_re = re.compile(r"^L\d+(?:-L?\d+)?$")


def strip_fences_preserve_lines(text: str) -> str:
    output_lines: list[str] = []
    fence_char = ""
    fence_len = 0
    lines = text.splitlines(keepends=True)
    in_frontmatter = (
        len(lines) >= 3
        and lines[0].rstrip("\r\n") == "---"
        and ":" in lines[1]
        and any(candidate.rstrip("\r\n") in ("---", "...") for candidate in lines[1:])
    )
    for index, line in enumerate(lines):
        raw_line = line.rstrip("\r\n")
        if in_frontmatter:
            output_lines.append("\n")
            if index > 0 and raw_line in ("---", "..."):
                in_frontmatter = False
            continue
        if not fence_char:
            match = fence_open_re.match(raw_line)
            if match:
                fence = match.group(1) or match.group(2)
                fence_char = fence[0]
                fence_len = len(fence)
                output_lines.append("\n")
                continue
            output_lines.append(line)
            continue
        stripped = raw_line.lstrip(" \t")
        if stripped.startswith(fence_char * fence_len) and stripped.strip(fence_char + " \t") == "":
            fence_char = ""
            fence_len = 0
        output_lines.append("\n")
    return "".join(output_lines)


def github_slug(heading: str) -> str:
    text = re.sub(r"!\[([^\]]*)\]\([^)]+\)", r"\1", heading)
    text = re.sub(r"\[([^\]]+)\]\([^)]+\)", r"\1", text)
    text = text.replace("`", "")
    text = re.sub(r"<[^>]+>", "", text)
    text = re.sub(r"(?<!\w)__?([^_]+)__?(?!\w)", r"\1", text)
    chars = [char for char in text.strip().lower() if char.isalnum() or char in (" ", "-", "_")]
    return "".join(chars).replace(" ", "-")


def collect_anchors(md_path: Path) -> set[str]:
    clean = strip_fences_preserve_lines(md_path.read_text(encoding="utf-8", errors="replace"))
    counts: dict[str, int] = defaultdict(int)
    anchors: set[str] = set()

    def register(heading_text: str) -> None:
        base = github_slug(heading_text)
        if not base:
            return
        seen = counts[base]
        counts[base] += 1
        anchors.add(base if seen == 0 else f"{base}-{seen}")

    lines = clean.splitlines()
    for index, line in enumerate(lines):
        heading_match = heading_re.match(line)
        if heading_match:
            register(heading_match.group(1))
        elif (
            index > 0
            and setext_underline_re.match(line)
            and lines[index - 1].strip()
            and not non_paragraph_re.match(lines[index - 1])
        ):
            register(lines[index - 1].strip())
        for html_match in html_anchor_re.finditer(line):
            anchors.add(html_match.group(1).lower())
    return anchors


def iter_markdown_files(repo_root: Path) -> list[Path]:
    return [
        path
        for path in sorted(repo_root.rglob("*.md"))
        if not any(part in ignored_dirs for part in path.relative_to(repo_root).parts)
        and not path.relative_to(repo_root).as_posix().startswith(ignored_prefixes)
    ]


def check_repo(repo_root: Path) -> tuple[list[str], int, int, int]:
    repo_root = repo_root.resolve()
    md_files = iter_markdown_files(repo_root)
    anchor_cache: dict[Path, set[str]] = {}
    errors: list[str] = []
    link_count = 0
    anchor_count = 0

    for path in md_files:
        rel = path.relative_to(repo_root).as_posix()
        clean = strip_fences_preserve_lines(path.read_text(encoding="utf-8", errors="replace"))
        for lineno, line in enumerate(clean.splitlines(), 1):
            masked = inline_code_re.sub("\uFFFC", line)
            for match in link_re.finditer(masked):
                target = match.group(1).strip()
                if not target or target.startswith("/") or scheme_re.match(target):
                    continue
                if "<" in target or ">" in target:
                    continue
                raw_path, has_hash, raw_anchor = target.partition("#")
                target_path = unquote(raw_path.split("?", 1)[0]).strip()
                anchor = unquote(raw_anchor).strip()
                if target_path:
                    link_count += 1
                    if malformed_line_anchor_re.search(target_path):
                        errors.append(
                            f"{rel}:{lineno}: malformed line anchor `{target}` (use `#L...` instead of `-L...`)"
                        )
                        continue
                    resolved = (path.parent / target_path).resolve()
                    if not resolved.exists():
                        errors.append(f"{rel}:{lineno}: broken link `{target}`")
                        continue
                else:
                    resolved = path.resolve()
                if has_hash and anchor and resolved.is_file() and resolved.suffix.lower() == ".md":
                    if line_anchor_re.match(anchor):
                        continue
                    anchor_count += 1
                    if resolved not in anchor_cache:
                        anchor_cache[resolved] = collect_anchors(resolved)
                    if anchor.lower() not in anchor_cache[resolved]:
                        target_rel = (
                            resolved.relative_to(repo_root).as_posix()
                            if resolved.is_relative_to(repo_root)
                            else str(resolved)
                        )
                        errors.append(
                            f"{rel}:{lineno}: broken anchor `{target}` (not found in {target_rel})"
                        )

    return errors, len(md_files), link_count, anchor_count


def main() -> None:
    errors, file_count, link_count, anchor_count = check_repo(root)
    if errors:
        sys.exit("\n".join(errors))
    print(
        f"Docs checks OK ({file_count} files, {link_count} relative links, {anchor_count} heading anchors)"
    )


if __name__ == "__main__":
    main()
