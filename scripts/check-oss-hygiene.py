#!/usr/bin/env python3
"""Open-source repository hygiene gate.

Prevents private directories, internal vendor/org names, hardcoded internal IDs,
and private backend/sandbox path references from leaking back into the public repo.
"""
from __future__ import annotations

import argparse
import os
import re
import subprocess
import sys
from pathlib import Path, PurePosixPath

FORBIDDEN_TOP_LEVEL = {
    "backend",
    "sandboxes",
    "evaluation",
    ".agents",
    ".claude",
    "docs",
    "go.mod",
    "go.sum",
    "tsh-runtime-release.json",
}

IGNORED_DIRS = {
    ".git",
    "node_modules",
    "output",
    "dist",
    "release",
    ".turbo",
    ".wrangler",
    ".venv",
    "__pycache__",
}

SELF_EXCLUDED_PATHS = {
    "scripts/check-oss-hygiene.py",
    "scripts/tests/test_check_oss_hygiene.py",
}

# Files that legitimately contain the Italian word "tutti" ("all").
ITALIAN_LOCALE_PATTERNS = (
    re.compile(r"^prompts/persona/[^/]+/it\.md$"),
    re.compile(r"^web/apps/landing/src/landing/i18n/(?:it|blog)\.ts$"),
    re.compile(r"^web/apps/landing/src/landing/i18n/faq\.json$"),
    re.compile(r"^web/apps/workbench/src/i18n/locales/it\.[^/]+\.ts$"),
    re.compile(r"(?:^|/)(?:locales|faqLocales|i18n)/it(?:\.[^/]+)?\.(?:ts|tsx|js|mjs|json|md)$"),
)

BINARY_EXTENSIONS = {
    ".png",
    ".jpg",
    ".jpeg",
    ".gif",
    ".webp",
    ".ico",
    ".icns",
    ".woff",
    ".woff2",
    ".ttf",
    ".otf",
    ".wasm",
    ".onnx",
    ".zip",
    ".tar",
    ".gz",
    ".xz",
    ".tgz",
    ".dmg",
    ".pdf",
    ".mp3",
    ".mp4",
    ".wav",
    ".ogg",
    ".bin",
    ".node",
}

ALWAYS_FORBIDDEN_RULES: tuple[tuple[str, re.Pattern[str]], ...] = (
    ("tutti-lab reference", re.compile(r"tutti-lab", re.IGNORECASE)),
    ("tutti. identifier", re.compile(r"\btutti\.", re.IGNORECASE)),
    ("tutti_ identifier", re.compile(r"\btutti_", re.IGNORECASE)),
    ("nexight reference", re.compile(r"nexight", re.IGNORECASE)),
    ("Agent37 reference", re.compile(r"agent37", re.IGNORECASE)),
    ("hardcoded internal DataFinder app ID", re.compile(r"\b20004242\b")),
    (
        "hardcoded Apple Team ID",
        re.compile(
            r"TeamIdentifier=[A-Z0-9]{10}|Developer ID Application:[^\"\n]*\([A-Z0-9]{10}\)"
        ),
    ),
    (
        "hardcoded Feishu webhook URL",
        re.compile(
            r"https://open\.feishu\.cn/open-apis/bot/v2/hook/(?!test\b)[A-Za-z0-9-]+"
        ),
    ),
    (
        "private backend/ or sandboxes/ path reference",
        re.compile(r"(?<![A-Za-z0-9_/-])(?:backend|sandboxes)/"),
    ),
)

BARE_TUTTI_RULE = ("non-Italian 'tutti' reference", re.compile(r"\btutti\b", re.IGNORECASE))


def is_italian_locale_file(rel_path: str) -> bool:
    return any(pattern.search(rel_path) for pattern in ITALIAN_LOCALE_PATTERNS)


def list_candidate_files(repo_root: Path) -> list[str]:
    if (repo_root / ".git").exists():
        try:
            raw = subprocess.check_output(
                ["git", "ls-files", "-co", "--exclude-standard", "-z"],
                cwd=repo_root,
                stderr=subprocess.DEVNULL,
            )
            return sorted(
                os.fsdecode(entry) for entry in raw.split(b"\0") if entry
            )
        except (OSError, subprocess.CalledProcessError):
            pass

    results: list[str] = []
    for dirpath, dirnames, filenames in os.walk(repo_root):
        dirnames[:] = sorted(d for d in dirnames if d not in IGNORED_DIRS)
        for name in sorted(filenames):
            rel = (Path(dirpath) / name).relative_to(repo_root).as_posix()
            results.append(rel)
    return results


def is_binary_file(path: Path, sample: bytes) -> bool:
    if path.suffix.lower() in BINARY_EXTENSIONS:
        return True
    return b"\x00" in sample


def check_repo(repo_root: Path) -> list[str]:
    repo_root = repo_root.resolve()
    violations: list[str] = []

    for entry in sorted(repo_root.iterdir(), key=lambda p: p.name):
        if entry.name in FORBIDDEN_TOP_LEVEL:
            violations.append(
                f"{entry.name}: forbidden private top-level path present in public repository"
            )

    for rel_path in list_candidate_files(repo_root):
        pure = PurePosixPath(rel_path)
        if any(part in IGNORED_DIRS for part in pure.parts):
            continue
        if rel_path in SELF_EXCLUDED_PATHS:
            continue
        if pure.parts and pure.parts[0] in FORBIDDEN_TOP_LEVEL:
            continue

        full_path = repo_root / rel_path
        if not full_path.is_file() or full_path.is_symlink():
            continue

        try:
            raw_bytes = full_path.read_bytes()
        except OSError as exc:
            violations.append(f"{rel_path}: could not read file ({exc})")
            continue

        if is_binary_file(full_path, raw_bytes[:8192]):
            continue

        text = raw_bytes.decode("utf-8", errors="replace")
        italian_whitelisted = is_italian_locale_file(rel_path)

        for lineno, line in enumerate(text.splitlines(), 1):
            for label, pattern in ALWAYS_FORBIDDEN_RULES:
                match = pattern.search(line)
                if match:
                    violations.append(
                        f"{rel_path}:{lineno}: forbidden {label} ({match.group(0)!r})"
                    )
            if not italian_whitelisted:
                match = BARE_TUTTI_RULE[1].search(line)
                if match:
                    # Avoid double-reporting when already caught by tutti-lab / tutti. / tutti_
                    after = line[match.end() : match.end() + 1]
                    if after not in ("-", ".", "_"):
                        violations.append(
                            f"{rel_path}:{lineno}: forbidden {BARE_TUTTI_RULE[0]} ({match.group(0)!r})"
                        )

    return violations


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Check OSS repository hygiene.")
    parser.add_argument(
        "--root",
        type=Path,
        default=Path(__file__).resolve().parents[1],
        help="Repository root to inspect (default: parent of scripts/).",
    )
    args = parser.parse_args(argv)
    violations = check_repo(args.root)
    if violations:
        print(
            f"OSS hygiene check failed with {len(violations)} violation(s):",
            file=sys.stderr,
        )
        for item in violations:
            print(f"  - {item}", file=sys.stderr)
        return 1
    print("OSS hygiene check passed.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
