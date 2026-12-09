"""Spec proposals (app/proposal.py): the checker and the read-only CLI commands.

A proposal is a model's reading of a half-written paper; it never touches paper.json or the
.tex (decided 2026-12-08). These tests run against examples/sample-paper (conftest)."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import pytest

from app import cli, proposal
from app.repo import Repo


def basis(kind: str = "inferred", refs: list[dict[str, Any]] | None = None) -> dict[str, Any]:
    return {"kind": kind, "refs": refs or []}


def good_proposal() -> dict[str, Any]:
    intro_ref = {
        "file": "sections/intro.tex",
        "line": 22,
        "quote": "This paper makes two observations.",
    }
    return {
        "version": 1,
        "message": {
            "says": "Snapshot pages can be prefetched from a stable working set.",
            "fields": {"problem": "Cold starts.", "stakes": "", "thesis": ""},
            "claims": ["c1"],
            "basis": basis("stated", [intro_ref]),
        },
        "claims": [
            {
                "id": "c1",
                "says": "The working set is stable across invocations.",
                "fields": {"evidence": "none yet", "scope": "the measured functions"},
                "sentence": intro_ref,
                "basis": basis("open"),
            }
        ],
        "sections": [
            {
                "id": "intro",
                "file": "sections/intro.tex",
                "line": 1,
                "heading": "Introduction",
                "says": "Shows why cold starts matter.",
                "basis": basis(),
                "paragraphs": [
                    {
                        "id": "p-intro-1",
                        "file": "sections/intro.tex",
                        "line_start": 4,
                        "first_words": "Function-as-a-Service (FaaS) platforms bill tenants",
                        "says": "FaaS scales to zero, so cold starts are frequent.",
                        "fields": {"function": "motivate"},
                        "claims": ["c1"],
                        "basis": basis(),
                    },
                    {
                        "id": "p-intro-new",
                        "says": "A planned paragraph.",
                        "basis": basis("intended", [intro_ref]),
                    },
                ],
            }
        ],
        "questions": [{"id": "q1", "about": ["c1"], "question": "Measured where?"}],
    }


def run_check(repo_path: Path, data: dict[str, Any]) -> list[proposal.Issue]:
    return proposal.check(Repo.at(repo_path), proposal.SpecProposal.model_validate(data))


def errors(issues: list[proposal.Issue]) -> list[str]:
    return [f"{i.where}: {i.message}" for i in issues if i.severity == "error"]


def test_a_good_proposal_has_no_errors(initialized_repo: Path) -> None:
    issues = run_check(initialized_repo, good_proposal())
    assert errors(issues) == []
    # The rest of the paper is neither proposed nor skipped: one coverage warning each.
    assert {i.where for i in issues if i.severity == "warning"} == {"coverage"}


@pytest.mark.parametrize(
    ("mutate", "expected"),
    [
        (lambda d: d["sections"][0]["paragraphs"][0].update(line_start=5), "no paragraph starts"),
        (
            lambda d: d["sections"][0]["paragraphs"][0].update(
                first_words="Something else here, long"
            ),
            "first_words do not match",
        ),
        (lambda d: d["sections"][0].update(line=2), "no \\section"),
        (lambda d: d["claims"][0].update(id="p-intro-1"), "also used"),
        (lambda d: d["claims"][0].update(id="message"), "also used"),
        (lambda d: d["sections"][0]["paragraphs"][0].update(claims=["c9"]), "unknown claim"),
        (lambda d: d["sections"][0].update(fields={"function": "x"}), "not a section field"),
        (lambda d: d["message"]["basis"].update(refs=[]), "needs at least one ref"),
        (lambda d: d["questions"][0].update(about=["nope"]), "unknown id"),
        (
            lambda d: d["sections"][0]["paragraphs"].append(
                dict(d["sections"][0]["paragraphs"][0], id="p-dup")
            ),
            "proposed twice",
        ),
        (
            lambda d: d["message"]["basis"]["refs"].append(
                {"file": "../outside.tex", "line": 1, "quote": "x"}
            ),
            "outside",
        ),
    ],
)
def test_check_reports_errors(initialized_repo: Path, mutate: Any, expected: str) -> None:
    data = good_proposal()
    mutate(data)
    found = errors(run_check(initialized_repo, data))
    assert any(expected in e for e in found), found


def test_check_warns_about_unfound_quotes_and_unasked_open_entries(initialized_repo: Path) -> None:
    data = good_proposal()
    data["message"]["basis"]["refs"][0]["quote"] = "Words that the paper never says."
    data["questions"] = []
    warnings = [str(i) for i in run_check(initialized_repo, data) if i.severity == "warning"]
    assert any("quote not found" in w for w in warnings)
    assert any("no question is about 'c1'" in w for w in warnings)


def test_ids_already_used_by_a_marker_are_refused(initialized_repo: Path) -> None:
    intro = initialized_repo / "sections" / "intro.tex"
    intro.write_text(intro.read_text().replace("\n\nProviders", "\n\n% @p c1\nProviders", 1))
    found = errors(run_check(initialized_repo, good_proposal()))
    assert any("already used" in e for e in found), found


def test_schema_errors_are_reported_by_load(tmp_path: Path) -> None:
    path = tmp_path / "p.json"
    data = good_proposal()
    data["message"]["basis"]["kind"] = "guessed"
    path.write_text(json.dumps(data))
    with pytest.raises(proposal.ProposalLoadError, match="message.basis.kind"):
        proposal.load_proposal(path)


def test_cli_skeleton_and_proposal(
    initialized_repo: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    spec_before = (initialized_repo / "paper.json").read_bytes()
    tex_before = {p: p.read_bytes() for p in initialized_repo.rglob("*.tex")}

    assert cli.main(["skeleton", str(initialized_repo)]) == 0
    skel = json.loads(capsys.readouterr().out)
    assert skel["spec_is_empty"] is True
    assert {"file": "sections/intro.tex", "line": 1} in [
        {"file": s["file"], "line": s["line"]} for s in skel["sections"]
    ]

    path = proposal.proposal_path(Repo.at(initialized_repo))
    path.write_text(json.dumps(good_proposal()))
    assert cli.main(["proposal", "check", str(initialized_repo)]) == 0
    assert "0 error(s)" in capsys.readouterr().out
    assert cli.main(["proposal", "show", str(initialized_repo)]) == 0
    shown = capsys.readouterr().out
    assert "## Questions for the authors" in shown and "p-intro-1" in shown

    bad = good_proposal()
    bad["claims"][0]["id"] = "bad id"
    path.write_text(json.dumps(bad))
    assert cli.main(["proposal", "check", str(initialized_repo)]) == 1

    # Read-only: neither the spec nor the source changed.
    assert (initialized_repo / "paper.json").read_bytes() == spec_before
    assert {p: p.read_bytes() for p in initialized_repo.rglob("*.tex")} == tex_before


def test_a_heading_can_be_skipped_and_long_says_are_flagged(initialized_repo: Path) -> None:
    data = good_proposal()
    data["skipped"] = [{"file": "sections/method.tex", "line_start": 1, "reason": "x"}]
    data["claims"][0]["says"] = " ".join(["word"] * 60)
    issues = [str(i) for i in run_check(initialized_repo, data)]
    assert not any("'Design'" in i for i in issues), issues
    assert not any("skipped[0]" in i for i in issues), issues
    assert any("says has 60 words" in i for i in issues), issues
