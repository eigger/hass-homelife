"""Regression checks for the HA workflow's changed-file decision."""

import subprocess
import unittest
from unittest.mock import patch

from backend_changes import should_run


class BackendChangesTest(unittest.TestCase):
    def test_manual_or_initial_push(self):
        self.assertTrue(should_run(""))
        self.assertTrue(should_run("0" * 40))

        self.assertTrue(should_run("base", forced=True))

    @patch("backend_changes.git")
    @patch("sys.stderr")
    def test_unavailable_or_empty_diff(self, stderr, git):
        git.return_value = b""
        self.assertTrue(should_run("base"))
        git.side_effect = subprocess.CalledProcessError(128, "git")
        self.assertTrue(should_run("base"))
        self.assertTrue(stderr.write.called)

    @patch("backend_changes.git")
    def test_frontend_only(self, git):
        git.return_value = (
            b"custom_components/homelife/frontend/scene/room.js\0"
            b"tests/frontend/room.test.mjs\0tests/browser/fixture.html\0"
            b".github/scripts/frame_changes.py\0.github/scripts/test_frame_changes.py\0"
            b".github/scripts/frontend_merge.py\0.github/scripts/test_frontend_merge.py\0"
            b".github/workflows/frontend.yml\0scripts/capture-frames.mjs\0"
            b"package.json\0package-lock.json\0.npmrc\0.nvmrc\0"
        )
        self.assertFalse(should_run("base"))
        git.assert_called_once_with(
            "diff", "--name-only", "--no-renames", "-z", "base", "HEAD", "--"
        )

    @patch("backend_changes.git")
    def test_delegate_other_changes_to_shared_workflow(self, git):
        for path in [
            "README.ko.md",
            "docs/images/demo.gif",
            "scripts/export_starter.py",
            "custom_components/homelife/manifest.json",
            "custom_components/homelife/apartment.py",
            "custom_components/homelife/translations/ko.json",
            "tests/components/homelife/test_init.py",
            "tests/conftest.py",
            "requirements_test_min.txt",
            "pyproject.toml",
            ".github/workflows/tests.yml",
            ".github/scripts/backend_changes.py",
            "tests/frontend_extra/file.py",
        ]:
            with self.subTest(path=path):
                git.return_value = path.encode() + b"\0"
                self.assertTrue(should_run("base"))
                git.return_value = b"package-lock.json\0" + git.return_value
                self.assertTrue(should_run("base"))


if __name__ == "__main__":
    unittest.main()
