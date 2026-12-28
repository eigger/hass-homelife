"""Decide whether the HA jobs have changed inputs. stdout is a GitHub output."""

import os
import subprocess
import sys

# Only frontend-only inputs from frontend.yml. apartment.py and this helper
# also affect Python checks. The shared workflow decides all other skips.
FRONTEND_DIRS = (
    "custom_components/homelife/frontend/",
    "tests/frontend/",
    "tests/browser/",
)
FRONTEND_FILES = {
    ".github/scripts/frame_changes.py",
    ".github/scripts/test_frame_changes.py",
    ".github/scripts/frontend_merge.py",
    ".github/scripts/test_frontend_merge.py",
    ".github/workflows/frontend.yml",
    "scripts/capture-frames.mjs",
    "package.json",
    "package-lock.json",
    ".npmrc",
    ".nvmrc",
}


def git(*args: str) -> bytes:
    """Read committed inputs, including both sides of a rename."""
    return subprocess.check_output(["git", *args])


def should_run(base: str, *, forced: bool = False) -> bool:
    """Call the shared workflow unless every changed path is frontend-only."""
    if forced or not base or not base.strip("0"):
        return True
    try:
        paths = git("diff", "--name-only", "--no-renames", "-z", base, "HEAD", "--")
    except subprocess.CalledProcessError as err:
        print(f"Could not compare inputs ({type(err).__name__})", file=sys.stderr)
        return True
    return not paths or any(
        not path.startswith(FRONTEND_DIRS) and path not in FRONTEND_FILES
        for path in map(os.fsdecode, paths.rstrip(b"\0").split(b"\0"))
    )


if __name__ == "__main__":
    run = should_run(
        os.environ.get("BASE", ""), forced=os.environ.get("FORCED") == "true"
    )
    print(f"backend={str(run).lower()}")
