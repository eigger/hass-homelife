"""Regression checks for the HA workflow's changed-file decision."""

import subprocess
import unittest
from unittest.mock import patch

from backend_changes import MANIFEST, should_run


class BackendChangesTest(unittest.TestCase):
    def test_manual_or_initial_push(self):
        self.assertTrue(should_run(""))
        self.assertTrue(should_run("0" * 40))

    @patch("backend_changes.git")
    @patch("sys.stderr")
    def test_unavailable_diff_or_invalid_manifest(self, stderr, git):
        git.side_effect = subprocess.CalledProcessError(128, "git")
        self.assertTrue(should_run("base"))
        for invalid in [b"not json", b"{}", b"null"]:
            git.side_effect = [MANIFEST.encode() + b"\0", invalid]
            self.assertTrue(should_run("base"))
        self.assertTrue(stderr.write.called)

    @patch("backend_changes.git")
    def test_paths(self, git):
        for path, expected in [
            ("README.ko.md", False),
            ("docs/images/demo.gif", False),
            ("scripts/export_starter.py", False),
            ("custom_components/homelife/frontend/scene/room.js", False),
            ("tests/frontend/room.test.mjs", False),
            ("tests/browser/fixture.html", False),
            ("custom_components/homelife/room.py", True),
            ("custom_components/homelife/translations/ko.json", True),
            ("tests/components/homelife/test_init.py", True),
            ("tests/conftest.py", True),
            ("requirements_test_min.txt", True),
            ("pyproject.toml", True),
        ]:
            with self.subTest(path=path):
                git.return_value = b"package-lock.json\0" + path.encode() + b"\0"
                self.assertEqual(should_run("base"), expected)

    @patch("backend_changes.git")
    def test_version_only_and_mixed_release(self, git):
        before = b'{"version":"1","requirements":[]}'
        after = b'{"version":"2","requirements":[]}'
        files = MANIFEST.encode() + b"\0docs/TESTING-BETA.md\0"
        git.side_effect = [files, before, after]
        self.assertFalse(should_run("base"))
        git.side_effect = [files, before, b'{"version":"2","requirements":["lib"]}']
        self.assertTrue(should_run("base"))
        git.side_effect = [
            files + b"custom_components/homelife/room.py\0",
            before,
            after,
        ]
        self.assertTrue(should_run("base"))


if __name__ == "__main__":
    unittest.main()
