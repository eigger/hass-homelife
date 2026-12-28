"""Regression checks for proof of a fully tested Frontend merge."""

import os
import subprocess
import unittest
from unittest.mock import patch

import frontend_merge as merge


class MergeTest(unittest.TestCase):
    def setUp(self):
        self.enterContext(
            patch.dict(
                os.environ,
                GITHUB_EVENT_NAME="push",
                GITHUB_REF="refs/heads/main",
                GITHUB_REPOSITORY="owner/home",
                GITHUB_SHA="merged",
                BEFORE="base",
                FORCED="false",
            )
        )
        self.pull = {
            "number": 12,
            "merged_at": "today",
            "merge_commit_sha": "merged",
            "head": {"sha": "head"},
            "base": {"ref": "main", "repo": {"full_name": "owner/home"}},
        }
        self.run = {
            "display_title": "Frontend PR #12 into main",
            "event": "pull_request",
            "id": 42,
            "head_sha": "head",
            "status": "completed",
            "conclusion": "success",
            "html_url": "https://example.org/run/42",
        }
        self.jobs = [
            {
                "name": name,
                "conclusion": "success",
                "steps": [{"name": step, "conclusion": "success"}],
            }
            for name, step in merge.TESTS.items()
        ]
        self.responses = {
            "/commits/merged/pulls?per_page=100": [self.pull],
            "/git/commits/merged": {
                "tree": {"sha": "tree"},
                "parents": [{"sha": "base"}],
            },
            "/git/commits/head": {"tree": {"sha": "tree"}},
            "/compare/base...head": {"status": "ahead"},
            "/actions/workflows/frontend.yml/runs?event=pull_request&head_sha=head&per_page=100": {
                "workflow_runs": [self.run]
            },
            "/actions/runs/42/jobs?filter=latest&per_page=100": {
                "total_count": len(self.jobs),
                "jobs": self.jobs,
            },
        }
        self.api = self.enterContext(
            patch.object(merge, "api", side_effect=self.responses.__getitem__)
        )

    def test_verified(self):
        self.assertIn("PR #12", merge.verified_merge())

    def test_only_normal_main_pushes(self):
        for changes in [
            {"GITHUB_EVENT_NAME": "pull_request"},
            {"GITHUB_EVENT_NAME": "workflow_dispatch"},
            {"GITHUB_REF": "refs/heads/other"},
            {"FORCED": "true"},
        ]:
            with patch.dict(os.environ, changes):
                self.assertIsNone(merge.verified_merge())
        self.api.assert_not_called()

    def test_direct_push_and_ambiguous_merges(self):
        for pulls in ([], [self.pull, self.pull]):
            self.responses["/commits/merged/pulls?per_page=100"] = pulls
            self.assertIsNone(merge.verified_merge())

    def test_unrelated_or_stale_merge(self):
        for changes in ({"merged_at": None}, {"merge_commit_sha": "other"}):
            with patch.dict(self.pull, changes):
                self.assertIsNone(merge.verified_merge())
        with patch.dict(self.pull["base"], ref="release"):
            self.assertIsNone(merge.verified_merge())
        with patch.dict(self.pull["base"]["repo"], full_name="other/home"):
            self.assertIsNone(merge.verified_merge())
        with patch.dict(os.environ, BEFORE="other"):
            self.assertIsNone(merge.verified_merge())
        with patch.dict(self.responses["/git/commits/head"]["tree"], sha="changed"):
            self.assertIsNone(merge.verified_merge())
        self.responses["/compare/base...head"]["status"] = "diverged"
        self.assertIsNone(merge.verified_merge())

    def test_only_latest_matching_run(self):
        for changes in (
            {"display_title": "Frontend PR #13 into main"},
            {"display_title": "Frontend PR #12 into release"},
            {"event": "push"},
            {"head_sha": "other"},
            {"status": "in_progress"},
        ):
            with patch.dict(self.run, changes):
                self.assertIsNone(merge.verified_merge())
        runs = next(
            v["workflow_runs"] for v in self.responses.values() if "workflow_runs" in v
        )
        runs.insert(0, dict(self.run, id=43, conclusion="failure"))
        self.assertIsNone(merge.verified_merge())

    def test_success_requires_every_test_step(self):
        for job in self.jobs:
            with patch.dict(job, conclusion="skipped"):
                self.assertIsNone(merge.verified_merge())
            with patch.dict(job["steps"][0], conclusion="skipped"):
                self.assertIsNone(merge.verified_merge())
            with patch.dict(job, steps=[]):
                self.assertIsNone(merge.verified_merge())
        self.jobs[-1] = self.jobs[0]
        self.assertIsNone(merge.verified_merge())
        self.jobs.pop()
        self.assertIsNone(merge.verified_merge())

    @patch("sys.stderr")
    @patch("builtins.print")
    def test_api_failure_runs_tests(self, output, stderr):
        self.api.side_effect = subprocess.CalledProcessError(1, "gh")
        merge.main()
        output.assert_called_with("verified=false")


if __name__ == "__main__":
    unittest.main()
