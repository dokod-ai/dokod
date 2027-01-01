#!/usr/bin/env python3
"""Reject new or changed dependency patches between two Git trees."""

import argparse
import json
import os
import posixpath
import re
import subprocess
import sys
from pathlib import PurePosixPath

import yaml


PACKAGE_ROOT_FILES = {"package.json", "pnpm-workspace.yaml"}
CONFIG_FILES = PACKAGE_ROOT_FILES | {"pnpm-lock.yaml"}
DEPENDENCY_FIELDS = ("dependencies", "devDependencies", "optionalDependencies", "peerDependencies")
PATCH_PACKAGE_COMMAND = re.compile(
    r"(?:^|[;&|\n])\s*(?:env\s+)?(?:\w+=\S+\s+)*"
    r"(?:(?:npx|bunx|npm\s+exec|(?:pnpm|yarn)(?:\s+(?:exec|dlx))?)(?:\s+-\S*)*\s+)?"
    r"(?:(?:\./)?node_modules/\.bin/)?patch-package(?=$|[\s;&|@])"
)
YAML_LOADER = getattr(yaml, "CSafeLoader", yaml.SafeLoader)
Declarations = dict[tuple[str, str, str], object]


def git(*args: str) -> bytes:
    return subprocess.check_output(["git", *args])


def git_paths(*args: str) -> set[str]:
    return {os.fsdecode(path) for path in git(*args).split(b"\0") if path}


def changed_paths(base_tree: str, head_tree: str) -> dict[str, str]:
    result = git("diff", "--name-status", "--find-renames", "--diff-filter=AMRT", "-z", base_tree, head_tree, "--")
    fields = iter(os.fsdecode(result).split("\0"))
    paths = {}
    for status in fields:
        if not status:
            break
        old_path = next(fields)
        path = next(fields) if status.startswith("R") else old_path
        paths[path] = old_path
    return paths


def mapping(value: object) -> dict:
    return value if isinstance(value, dict) else {}


def package_json_declarations(path: str, config: dict, declarations: Declarations) -> None:
    for field in (*DEPENDENCY_FIELDS, "resolutions"):
        for name, spec in mapping(config.get(field)).items():
            patch_package = name == "patch-package" or (
                isinstance(spec, str) and spec.startswith("npm:patch-package@")
            )
            if field in DEPENDENCY_FIELDS and patch_package:
                declarations[path, field, name] = spec
            if isinstance(spec, str) and spec.startswith("patch:"):
                declarations[path, field, name] = spec

    for name, script in mapping(config.get("scripts")).items():
        if isinstance(script, str) and PATCH_PACKAGE_COMMAND.search(script):
            declarations[path, "scripts", name] = script


def tree_patches(tree: str, paths: set[str]) -> tuple[Declarations, set[str]]:
    declarations: Declarations = {}
    patch_files = set()
    for path in sorted(paths):
        filename = posixpath.basename(path)
        if filename not in CONFIG_FILES:
            continue

        contents = git("show", f"{tree}:{path}")
        try:
            if filename == "package.json":
                config = mapping(json.loads(contents))
                package_json_declarations(path, config, declarations)
                docs = (config.get("pnpm"),)
                field = "pnpm.patchedDependencies"
            else:
                docs = list(yaml.load_all(contents, Loader=YAML_LOADER))
                field = "patchedDependencies"
        except (ValueError, yaml.YAMLError) as error:
            raise ValueError(f"Could not read {path!r} in Git tree {tree}. {error}") from error

        for doc in docs:
            for selector, entry in mapping(mapping(doc).get("patchedDependencies")).items():
                if isinstance(entry, dict):
                    patch = entry.get("path")
                    if filename == "pnpm-lock.yaml":
                        entry = entry.get("hash", entry)
                else:
                    patch = None if filename == "pnpm-lock.yaml" else entry
                declarations[path, field, str(selector)] = entry
                if isinstance(patch, str):
                    patch_files.add(posixpath.normpath(posixpath.join(posixpath.dirname(path), patch)))

    return declarations, patch_files


def is_patch_file(path: str, referenced_files: set[str], patch_dirs: set[PurePosixPath]) -> bool:
    file = PurePosixPath(path)
    return path in referenced_files or (
        file.suffix in {".patch", ".diff"} and any(parent in patch_dirs for parent in file.parents)
    )


def check(base: str, head: str) -> list[str]:
    base_tree = git("rev-parse", "--verify", "--end-of-options", f"{base}^{{tree}}").decode().strip()
    head_tree = git("rev-parse", "--verify", "--end-of-options", f"{head}^{{tree}}").decode().strip()
    base_paths = git_paths("ls-tree", "--full-tree", "-r", "--name-only", "-z", base_tree)
    head_paths = git_paths("ls-tree", "--full-tree", "-r", "--name-only", "-z", head_tree)
    base_patches, base_patch_files = tree_patches(base_tree, base_paths)
    head_patches, head_patch_files = tree_patches(head_tree, head_paths)
    referenced_files = base_patch_files | head_patch_files
    package_dirs = {PurePosixPath(".")} | {
        PurePosixPath(path).parent for path in base_paths | head_paths if posixpath.basename(path) in PACKAGE_ROOT_FILES
    }
    patch_dirs = {package / directory for package in package_dirs for directory in ("patches", ".yarn/patches")}

    errors = []
    for (path, field, selector), entry in sorted(head_patches.items()):
        key = (path, field, selector)
        if key not in base_patches or base_patches[key] != entry:
            errors.append(f"{path!r} changes or adds {field} entry {selector!r}.")

    for path, old_path in sorted(changed_paths(base_tree, head_tree).items()):
        if is_patch_file(path, referenced_files, patch_dirs) or is_patch_file(old_path, referenced_files, patch_dirs):
            if path == old_path:
                errors.append(f"{path!r} is a new or changed dependency patch file.")
            else:
                errors.append(f"Dependency patch file {old_path!r} was renamed to {path!r}.")

    return errors


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("base", help="Git revision or tree to compare against")
    parser.add_argument("head", help="Git revision or tree to check")
    args = parser.parse_args()

    try:
        errors = check(args.base, args.head)
    except (subprocess.CalledProcessError, ValueError) as error:
        print(f"Could not check dependency patches. {error}", file=sys.stderr)
        return 2

    if errors:
        print("dokod disallows new or changed dependency patches.", file=sys.stderr)
        for error in errors:
            print(f"  {error}", file=sys.stderr)
        print(
            "Use an upstream release with the fix. For dependency metadata, use overrides or "
            "packageExtensions where applicable. If a patch is unavoidable, get explicit user approval "
            "before writing it or changing this check to permit it.",
            file=sys.stderr,
        )
        return 1

    print("Dependency patch policy passed.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
