"""Regression checks for when the Frontend workflow draws the review frames."""

import subprocess
import unittest
from unittest.mock import patch

from frame_changes import frames_needed


class FrameChangesTest(unittest.TestCase):
    def test_events(self):
        self.assertTrue(frames_needed("workflow_dispatch", ""))
        self.assertFalse(frames_needed("push", "base"))

    @patch("frame_changes.git")
    def test_paths(self, git):
        front = "custom_components/homelife/frontend/"
        for path, expected in [
            (front + "scene/seat-moves.js", True),
            (front + "character-motion.js", True),
            (front + "diorama-scene.js", True),
            (front + "resident-seats.js", True),
            ("tests/frontend/motion-audit/frames.txt", True),
            ("scripts/capture-frames.mjs", True),
            (front + "panel.js", False),
            (front + "strings.js", False),
            ("tests/frontend/room.test.mjs", False),
            ("tests/browser/diorama.test.mjs", False),
        ]:
            with self.subTest(path=path):
                git.return_value = b"README.md\0" + path.encode() + b"\0"
                self.assertEqual(frames_needed("pull_request", "base"), expected)

    @patch("frame_changes.git")
    @patch("sys.stderr")
    def test_unavailable_diff(self, stderr, git):
        git.side_effect = subprocess.CalledProcessError(128, "git")
        self.assertTrue(frames_needed("pull_request", "base"))


if __name__ == "__main__":
    unittest.main()
