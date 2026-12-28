"""Skip Frontend tests only with evidence from the merged PR (standards v1.4.0)."""

import json
import os
import subprocess
import sys

# Match the job and step names in frontend.yml. A successful workflow may
# contain skipped jobs or steps; require a real result for every shard.
TESTS = {
    "unit": "Run npm test",
    **{f"browser ({i})": "Run npm run test:browser" for i in range(1, 7)},
}


def api(path):
    return json.loads(
        subprocess.check_output(
            ["gh", "api", f"repos/{os.environ['GITHUB_REPOSITORY']}{path}"],
            timeout=15,
        )
    )


def tested(run):
    if run["status"] != "completed" or run["conclusion"] != "success":
        return False
    data = api(f"/actions/runs/{run['id']}/jobs?filter=latest&per_page=100")
    if len(data["jobs"]) != data["total_count"]:
        return False
    remaining = set(TESTS)
    for job in data["jobs"]:
        name = job["name"]
        if name not in TESTS:
            continue
        if name not in remaining or job["conclusion"] != "success":
            return False
        if not any(
            step["name"] == TESTS[name] and step["conclusion"] == "success"
            for step in job["steps"]
        ):
            return False
        remaining.remove(name)
    return not remaining


def verified_merge():
    """The PR head must include the former main and have the exact merged tree."""
    if (
        os.environ["GITHUB_EVENT_NAME"] != "push"
        or os.environ["GITHUB_REF"] != "refs/heads/main"
        or os.environ["FORCED"] != "false"
    ):
        return None
    commit = os.environ["GITHUB_SHA"]
    pulls = [
        pr
        for pr in api(f"/commits/{commit}/pulls?per_page=100")
        if pr["merged_at"]
        and pr["merge_commit_sha"] == commit
        and pr["base"]["ref"] == "main"
        and pr["base"]["repo"]["full_name"] == os.environ["GITHUB_REPOSITORY"]
    ]
    if len(pulls) != 1:
        return None
    head = pulls[0]["head"]["sha"]
    merged = api(f"/git/commits/{commit}")
    parent = merged["parents"][0]["sha"]
    if parent != os.environ["BEFORE"]:
        return None
    if api(f"/git/commits/{head}")["tree"]["sha"] != merged["tree"]["sha"]:
        return None
    if api(f"/compare/{parent}...{head}")["status"] not in ("ahead", "identical"):
        return None
    runs = api(
        f"/actions/workflows/frontend.yml/runs?event=pull_request&head_sha={head}&per_page=100"
    )
    matching = [
        run
        for run in runs["workflow_runs"]
        if run["head_sha"] == head and run["event"] == "pull_request"
    ]
    latest = max(matching, key=lambda run: run["id"], default=None)
    # GitHub can clear pull_requests after deleting the source branch. The
    # workflow sets this title from the event, independent of the PR title.
    expected = f"Frontend PR #{pulls[0]['number']} into main"
    if latest and latest["display_title"] == expected and tested(latest):
        return f"PR #{pulls[0]['number']} ({latest['html_url']})"
    return None


def main():
    try:
        proof = verified_merge()
    except (
        OSError,
        subprocess.SubprocessError,
        ValueError,
        KeyError,
        IndexError,
        TypeError,
    ) as err:
        print(f"Could not verify Frontend results: {err}", file=sys.stderr)
        proof = None
    if proof:
        message = f"Skipping duplicate Frontend tests. This tree passed on {proof}."
        print(message, file=sys.stderr)
        with open(os.environ["GITHUB_STEP_SUMMARY"], "a", encoding="utf-8") as summary:
            print(message, file=summary)
    print(f"verified={str(bool(proof)).lower()}")


if __name__ == "__main__":
    main()
