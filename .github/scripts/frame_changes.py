"""Decide whether the review frames need drawing. stdout is a GitHub output."""

import fnmatch
import os
import subprocess
import sys

from backend_changes import git

FRONTEND = "custom_components/homelife/frontend/"
# What moves or places a figure in a scene, and what draws the frames.
MOTION = (
    FRONTEND + "scene/*",
    FRONTEND + "vendor/*",
    FRONTEND + "assets/models/*",
    FRONTEND + "diorama-*.js",
    FRONTEND + "character-motion.js",
    FRONTEND + "resident-*.js",
    FRONTEND + "sleep-dream.js",
    "tests/frontend/motion-audit/*",
    "tests/browser/fixture.html",
    "scripts/capture-frames.mjs",
    "custom_components/homelife/apartment.py",
    "package.json",
    "package-lock.json",
    ".github/workflows/frontend.yml",
    ".github/scripts/frame_changes.py",
)


def frames_needed(event: str, base: str) -> bool:
    """A manual run always draws them, a PR only for motion files, a push never."""
    if event == "workflow_dispatch":
        return True
    if event != "pull_request":
        return False
    try:
        paths = git("diff", "--name-only", "--no-renames", "-z", base, "HEAD", "--")
    except subprocess.CalledProcessError as err:
        print(f"Could not compare inputs ({type(err).__name__})", file=sys.stderr)
        return True
    return any(
        fnmatch.fnmatchcase(os.fsdecode(path), pattern)
        for path in paths.split(b"\0")
        for pattern in MOTION
    )


if __name__ == "__main__":
    run = frames_needed(os.environ.get("EVENT", ""), os.environ.get("BASE", ""))
    print(f"frames={str(run).lower()}")
