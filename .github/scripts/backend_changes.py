"""Decide whether the HA jobs have changed inputs. stdout is a GitHub output."""

import json
import os
import subprocess
import sys

DOMAIN = "custom_components/homelife/"
MANIFEST = DOMAIN + "manifest.json"


def git(*args: str) -> bytes:
    """Read committed inputs, including both sides of a rename."""
    return subprocess.check_output(["git", *args])


def manifest(ref: str) -> dict:
    """Version bumps alone are checked by HACS and hassfest."""
    data = json.loads(git("show", f"{ref}:{MANIFEST}"))
    del data["version"]
    return data


def backend_changed(base: str) -> bool:
    """On a PR, HEAD is the merge result and base is the target branch SHA."""
    if not base or not base.strip("0"):
        return True
    paths = git("diff", "--name-only", "--no-renames", "-z", base, "HEAD", "--")
    for raw in paths.split(b"\0"):
        path = os.fsdecode(raw)
        if path.startswith((DOMAIN + "frontend/", "tests/frontend/", "tests/browser/")):
            continue
        if path == MANIFEST:
            if manifest(base) != manifest("HEAD"):
                return True
            continue
        if path.startswith(
            (
                "custom_components/",
                "scripts/compare_plans.py",
                "scripts/planner_map.py",
                "tests/",
                "requirements",
            )
        ) or path in {
            "pyproject.toml",
            "hacs.json",
            "pytest.ini",
            "ruff.toml",
            ".ruff.toml",
        }:
            return True
    return False


def should_run(base: str) -> bool:
    """Only a successful comparison can skip the protected checks."""
    try:
        return backend_changed(base)
    except (subprocess.CalledProcessError, ValueError, KeyError, TypeError) as err:
        print(f"Could not compare inputs ({type(err).__name__})", file=sys.stderr)
        return True


if __name__ == "__main__":
    run = should_run(os.environ.get("BASE", ""))
    print(f"backend={str(run).lower()}")
