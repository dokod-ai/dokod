import subprocess
import sys
import tempfile
import unittest
from pathlib import Path


SCRIPT = Path(__file__).resolve().parents[1] / "check-dependency-patches.py"
PATCH_FILE = "patches/example.patch"
LOCKFILE_V10 = """\
lockfileVersion: '9.0'
patchedDependencies:
  example@1.0.0:
    hash: original-hash
    path: patches/example.patch
"""
LOCKFILE_V12 = """\
---
lockfileVersion: '9.0'
importers:
  .:
    configDependencies: {}
    packageManagerDependencies:
      pnpm:
        specifier: 12.30.1
        version: 12.30.1
---
lockfileVersion: '9.0'
patchedDependencies:
  example@1.0.0: original-hash
"""


class CheckDependencyPatchesTest(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.repo = Path(directory.name)
        self.git("init", "-q")
        self.git("config", "user.name", "Dependency patch test")
        self.git("config", "user.email", "patch-check@example.test")
        self.write("pnpm-workspace.yaml", f"patchedDependencies:\n  example@1.0.0: {PATCH_FILE}\n")
        self.write("pnpm-lock.yaml", LOCKFILE_V10)
        self.write(PATCH_FILE, "original patch\n")
        self.commit()

    def git(self, *args):
        subprocess.run(["git", *args], cwd=self.repo, check=True, capture_output=True, text=True)

    def write(self, name, contents):
        path = self.repo / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(contents)

    def commit(self):
        self.git("add", "--all")
        self.git("-c", "core.hooksPath=/dev/null", "-c", "commit.gpgsign=false", "commit", "-qm", "Patch test")

    def check(self, status, message):
        self.commit()
        result = subprocess.run(
            [sys.executable, str(SCRIPT), "HEAD^", "HEAD"],
            cwd=self.repo,
            capture_output=True,
            text=True,
        )
        self.assertEqual(result.returncode, status, result.stdout + result.stderr)
        self.assertIn(message, result.stdout + result.stderr)

    def test_migration_preserves_patch_hash(self):
        self.write("pnpm-lock.yaml", LOCKFILE_V12)
        self.check(0, "Dependency patch policy passed.")

    def test_migration_rejects_changed_patch_hash(self):
        self.write("pnpm-lock.yaml", LOCKFILE_V12.replace("original-hash", "different-hash"))
        self.check(1, "changes or adds patchedDependencies entry 'example@1.0.0'")

    def test_rejects_new_patch_in_multidocument_lockfile(self):
        self.write("pnpm-lock.yaml", LOCKFILE_V12)
        self.commit()
        self.write("pnpm-lock.yaml", LOCKFILE_V12 + "  new@1.0.0: new-hash\n")
        self.check(1, "changes or adds patchedDependencies entry 'new@1.0.0'")

    def test_rejects_changed_patch_file(self):
        self.write(PATCH_FILE, "changed patch\n")
        self.check(1, f"'{PATCH_FILE}' is a new or changed dependency patch file.")

    def test_lockfile_hash_is_not_a_patch_path(self):
        self.write("pnpm-lock.yaml", LOCKFILE_V12)
        self.write("original-hash", "unrelated file\n")
        self.check(0, "Dependency patch policy passed.")
