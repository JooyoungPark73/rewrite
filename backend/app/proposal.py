"""Spec proposals: a model's reading of a half-written paper, for the author to accept.

Decided 2026-12-08 (the author's call, "option A"): someone joining a paper that is already
half written needs a spec to work with, and writing one from scratch for fifty paragraphs is
the slow part. An agent (the `spec-from-draft` skill in `skills/`) reads the draft and the
authors' own notes and writes a *proposal* to `.rewrite/spec-proposal.json`. Nothing in the
proposal reaches the spec by itself: the author accepts, edits or rejects each entry in the
Spec tab, and accepting goes through the spec editor like any other human edit, so the spec
stays human-owned (PLAN.md, the data model section).

This module writes nothing. It defines the proposal's shape, checks a proposal against the
paper's source and current spec (`rewrite proposal check`), renders it as Markdown for
reading (`rewrite proposal show`), and describes the paper's skeleton for the agent
(`rewrite skeleton`) so that every proposed paragraph names a paragraph exactly as the app's
scanner splits the source, which is what accepting it (inserting its `% @p` marker) needs.

Every entry carries a `basis`, where the proposal got it from:

- `stated`: the draft itself says it (a topic sentence, a contribution bullet); refs quote it.
- `intended`: the authors' own notes say it (a plan or outline file, a README, a `%` comment
  or `\\todo` in the source, review notes); refs quote it.
- `inferred`: the agent's reading; no source states it. The author should check these first.
- `open`: the sources do not settle it (they disagree, or say nothing); a question in
  `questions` asks the authors.
"""

from __future__ import annotations

import json
from dataclasses import dataclass
from pathlib import Path
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, ValidationError

from app import anchors, skeleton
from app.files import NotTextError, PathError, TooLargeError, read_text_file, resolve_in_repo
from app.repo import Repo
from app.spec import (
    CLAIM_ANCHOR_MAX,
    ID_RE,
    LEVEL_FIELDS,
    all_ids,
    iter_tree,
    load_spec,
)

PROPOSAL_NAME = "spec-proposal.json"  # under .rewrite/
QUOTE_WINDOW_BEFORE = 3  # a ref's quote may start this many lines before its `line`
QUOTE_WINDOW_AFTER = 15  # ... and run this many lines after it
FIRST_WORDS_MIN = 20  # characters of `first_words` needed to recognise a paragraph
MAX_LISTED = 8  # uncovered paragraphs listed by name in one warning
SAYS_MAX_WORDS = 40  # a `says` is one short sentence; the skill asks for about 30 words

BasisKind = Literal["stated", "intended", "inferred", "open"]


# --------------------------------------------------------------------------- model


class SourceRef(BaseModel):
    """A short verbatim quote and where it is: a .tex file of the paper or any text file of
    the repo (a plan, an outline, review notes)."""

    model_config = ConfigDict(extra="forbid")

    file: str  # repo-relative path
    line: int = Field(ge=1)  # 1-based line the quote starts on
    quote: str


class Basis(BaseModel):
    model_config = ConfigDict(extra="forbid")

    kind: BasisKind
    refs: list[SourceRef] = Field(default_factory=list)
    note: str = ""  # why this reading, or what is unsettled


class ProposedMessage(BaseModel):
    model_config = ConfigDict(extra="forbid")

    says: str
    fields: dict[str, str] = Field(default_factory=dict)  # problem, stakes, thesis
    claims: list[str] = Field(default_factory=list)
    basis: Basis


class ProposedClaim(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str
    says: str
    fields: dict[str, str] = Field(default_factory=dict)  # evidence, scope
    # The one sentence of the draft that states the claim (becomes the claim's anchor).
    sentence: SourceRef | None = None
    basis: Basis


class ProposedParagraph(BaseModel):
    """An existing paragraph (file + line_start + first_words, as `rewrite skeleton` lists
    it), or a planned one (all three left out) that the draft does not have yet."""

    model_config = ConfigDict(extra="forbid")

    id: str
    file: str | None = None
    line_start: int | None = Field(default=None, ge=1)
    first_words: str = ""  # the paragraph's text start, as `rewrite skeleton` shows it
    says: str
    fields: dict[str, str] = Field(default_factory=dict)  # function
    claims: list[str] = Field(default_factory=list)
    basis: Basis

    @property
    def planned(self) -> bool:
        return self.file is None


class ProposedSection(BaseModel):
    """An existing \\section or \\subsection (file + line of the heading), or a planned one."""

    model_config = ConfigDict(extra="forbid")

    id: str
    file: str | None = None
    line: int | None = Field(default=None, ge=1)
    heading: str | None = None
    says: str  # the section's promise to the reader
    fields: dict[str, str] = Field(default_factory=dict)  # figure_story
    claims: list[str] = Field(default_factory=list)
    basis: Basis
    paragraphs: list[ProposedParagraph] = Field(default_factory=list)

    @property
    def planned(self) -> bool:
        return self.file is None


class Question(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str
    about: list[str] = Field(default_factory=list)  # proposal ids ("message" for the message)
    question: str
    why: str = ""  # what the answer changes in the spec


class Skipped(BaseModel):
    """A paragraph (or a heading, by its line) deliberately left without a spec entry."""

    model_config = ConfigDict(extra="forbid")

    file: str
    line_start: int = Field(ge=1)  # the paragraph's first line, or the heading's line
    reason: str


class SpecProposal(BaseModel):
    model_config = ConfigDict(extra="forbid")

    version: Literal[1]
    generated_at: str = ""  # ISO date-time
    git_sha: str = ""  # HEAD of the paper repo when the draft was read
    sources: list[str] = Field(default_factory=list)  # the notes read for intent (paths)
    message: ProposedMessage
    claims: list[ProposedClaim] = Field(default_factory=list)
    sections: list[ProposedSection] = Field(default_factory=list)
    questions: list[Question] = Field(default_factory=list)
    skipped: list[Skipped] = Field(default_factory=list)


def proposal_path(repo: Repo) -> Path:
    return repo.rewrite_dir / PROPOSAL_NAME


class ProposalLoadError(Exception):
    pass


def load_proposal(path: Path) -> SpecProposal:
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except FileNotFoundError as exc:
        raise ProposalLoadError(f"no proposal at {path}") from exc
    except (OSError, UnicodeDecodeError) as exc:
        raise ProposalLoadError(f"cannot read {path}: {exc}") from exc
    except json.JSONDecodeError as exc:
        raise ProposalLoadError(f"{path}: invalid JSON at line {exc.lineno}: {exc.msg}") from exc
    try:
        return SpecProposal.model_validate(data)
    except ValidationError as exc:
        lines = [
            f"  {'.'.join(str(p) for p in e['loc']) or '(top)'}: {e['msg']}" for e in exc.errors()
        ]
        raise ProposalLoadError(
            f"{path} does not match the proposal schema:\n" + "\n".join(lines)
        ) from exc


# --------------------------------------------------------------------------- skeleton


def scan_repo(repo: Repo) -> skeleton.DocScan:
    return skeleton.scan_document(repo.root, repo.main)


def skeleton_json(repo: Repo) -> dict[str, object]:
    """What an agent needs to name the paper's parts exactly as the app does."""
    scan = scan_repo(repo)
    spec, _, _ = load_spec(repo)
    view = anchors.skeleton_view(spec, scan)
    used = (all_ids(spec) if spec is not None else set()) | anchors.reserved_ids(repo, scan)
    return {
        "main": scan.main,
        "files": scan.files,
        "spec_is_empty": spec is None or not any(True for _ in iter_tree(spec)),
        "used_ids": sorted(used),
        "sections": [
            {
                "file": h.file,
                "line": h.line,
                "kind": h.kind,
                "heading": h.heading,
                "label": h.label,
                "adopted_id": adopted,
            }
            for h, adopted in view.sections
        ],
        "paragraphs": [
            {
                "file": p.file,
                "line_start": p.line_start,
                "line_end": p.line_end,
                "section_heading": p.section_heading,
                "marker_id": p.marker_id,
                "first_words": p.text[:100],
            }
            for p in view.paragraphs
        ],
        "labels": [
            {"label": lab.label, "kind": lab.kind, "file": lab.file, "line": lab.line}
            for lab in skeleton.scan_labels(scan)
        ],
    }


# --------------------------------------------------------------------------- check


@dataclass
class Issue:
    severity: Literal["error", "warning"]
    where: str  # e.g. "sections[2].paragraphs[0]" or "p-intro-1"
    message: str

    def __str__(self) -> str:
        return f"{self.severity:7} {self.where}: {self.message}"


def _collapse(text: str) -> str:
    return " ".join(text.split())


class _Files:
    """Repo text files read once each, for quote checks."""

    def __init__(self, repo: Repo, scan: skeleton.DocScan) -> None:
        self.repo = repo
        self.lines: dict[str, list[str]] = dict(scan.lines)

    def get(self, rel: str) -> list[str] | str:
        """The file's lines, or an error message."""
        if rel in self.lines:
            return self.lines[rel]
        try:
            resolve_in_repo(self.repo.root, rel)
            text, _ = read_text_file(self.repo.root, rel)
        except FileNotFoundError:
            return f"no such file: {rel}"
        except (PathError, NotTextError, TooLargeError, OSError) as exc:
            return f"cannot read {rel}: {exc}"
        self.lines[rel] = skeleton.split_lines(text)
        return self.lines[rel]


def check(repo: Repo, proposal: SpecProposal) -> list[Issue]:
    """Everything that would stop an entry from being accepted (errors) or that the author
    should know before reading the proposal (warnings). An empty list is a clean proposal."""
    issues: list[Issue] = []
    scan = scan_repo(repo)
    spec, _, _ = load_spec(repo)
    files = _Files(repo, scan)

    def error(where: str, message: str) -> None:
        issues.append(Issue("error", where, message))

    def warn(where: str, message: str) -> None:
        issues.append(Issue("warning", where, message))

    # --- ids
    taken = (all_ids(spec) if spec is not None else set()) | anchors.reserved_ids(repo, scan)
    seen: dict[str, str] = {"message": "message"}
    entries: list[tuple[str, str, str]] = []  # (where, id, level)
    entries += [(f"claims[{i}]", c.id, "claim") for i, c in enumerate(proposal.claims)]
    for si, sec in enumerate(proposal.sections):
        entries.append((f"sections[{si}]", sec.id, "section"))
        entries += [
            (f"sections[{si}].paragraphs[{pi}]", p.id, "paragraph")
            for pi, p in enumerate(sec.paragraphs)
        ]
    for where, node_id, _ in entries:
        if not ID_RE.match(node_id):
            error(where, f"invalid id {node_id!r} (letters, digits, '_', '.', ':', '-'; ≤80)")
        elif node_id in seen:
            error(where, f"id {node_id!r} is also used at {seen[node_id]}")
        elif node_id in taken:
            error(where, f"id {node_id!r} is already used by the spec or a marker in the source")
        seen[node_id] = where

    # --- fields
    def check_fields(where: str, level: str, fields: dict[str, str]) -> None:
        for key in fields:
            if key not in LEVEL_FIELDS[level]:
                allowed = ", ".join(LEVEL_FIELDS[level])
                error(f"{where}.fields.{key}", f"not a {level} field (allowed: {allowed})")

    check_fields("message", "message", proposal.message.fields)
    for i, claim in enumerate(proposal.claims):
        check_fields(f"claims[{i}]", "claim", claim.fields)
    for si, sec in enumerate(proposal.sections):
        check_fields(f"sections[{si}]", "section", sec.fields)
        for pi, para in enumerate(sec.paragraphs):
            check_fields(f"sections[{si}].paragraphs[{pi}]", "paragraph", para.fields)

    # --- claim links
    known_claims = {c.id for c in proposal.claims}
    if spec is not None:
        known_claims |= {c.id for c in spec.claims}

    def check_links(where: str, claims: list[str]) -> None:
        for claim_id in claims:
            if claim_id not in known_claims:
                error(where, f"links unknown claim {claim_id!r}")

    check_links("message", proposal.message.claims)
    for si, sec in enumerate(proposal.sections):
        check_links(f"sections[{si}]", sec.claims)
        for pi, para in enumerate(sec.paragraphs):
            check_links(f"sections[{si}].paragraphs[{pi}]", para.claims)

    # --- quotes
    def check_ref(where: str, ref: SourceRef) -> None:
        lines = files.get(ref.file)
        if isinstance(lines, str):
            error(where, lines)
            return
        quote = _collapse(ref.quote)
        if not quote:
            error(where, "empty quote")
            return
        lo = max(0, ref.line - 1 - QUOTE_WINDOW_BEFORE)
        hi = min(len(lines), ref.line + QUOTE_WINDOW_AFTER)
        if quote not in _collapse(" ".join(lines[lo:hi])):
            warn(where, f"quote not found near {ref.file}:{ref.line}: {quote[:60]!r}")

    def check_basis(where: str, basis: Basis) -> None:
        if basis.kind in ("stated", "intended") and not basis.refs:
            error(where, f"basis {basis.kind!r} needs at least one ref quoting the source")
        for ri, ref in enumerate(basis.refs):
            check_ref(f"{where}.basis.refs[{ri}]", ref)

    asked = {about for q in proposal.questions for about in q.about}

    def check_entry(where: str, node_id: str, says: str, basis: Basis) -> None:
        if not says.strip():
            warn(where, "says is empty")
        elif len(says.split()) > SAYS_MAX_WORDS:
            count = len(says.split())
            warn(where, f"says has {count} words; keep it to one short sentence")
        check_basis(where, basis)
        if basis.kind == "open" and node_id not in asked:
            warn(where, f"basis is 'open' but no question is about {node_id!r}")

    check_entry("message", "message", proposal.message.says, proposal.message.basis)
    for i, claim in enumerate(proposal.claims):
        check_entry(f"claims[{i}]", claim.id, claim.says, claim.basis)
        if claim.sentence is not None:
            check_ref(f"claims[{i}].sentence", claim.sentence)
            if len(claim.sentence.quote) > CLAIM_ANCHOR_MAX:
                error(f"claims[{i}].sentence", f"over {CLAIM_ANCHOR_MAX} characters")

    # --- sections and paragraphs against the skeleton
    view = anchors.skeleton_view(spec, scan)
    headings = {(h.file, h.line): (h, adopted) for h, adopted in view.sections}
    paragraphs = {(p.file, p.line_start): p for p in scan.paragraphs}
    proposed_headings: set[tuple[str, int]] = set()
    proposed_paragraphs: set[tuple[str, int]] = set()
    last_ordinal = 0

    for si, sec in enumerate(proposal.sections):
        where = f"sections[{si}] ({sec.id})"
        check_entry(where, sec.id, sec.says, sec.basis)
        if sec.planned:
            if sec.line is not None or sec.heading is not None:
                error(where, "a planned section has no file, line or heading; give all or none")
        elif sec.line is None:
            error(where, "an existing section needs the line of its heading")
        else:
            key = (sec.file or "", sec.line)
            found = headings.get(key)
            if found is None:
                error(where, f"no \\section or \\subsection at {key[0]}:{key[1]}")
            else:
                heading, adopted = found
                if sec.heading is not None and _collapse(sec.heading) != heading.heading:
                    warn(where, f"heading is {heading.heading!r} in the source")
                if adopted:
                    warn(where, f"already in the spec as {adopted!r}")
                if key in proposed_headings:
                    error(where, "this heading is proposed twice")
                proposed_headings.add(key)
                ordinal = scan.ordinal(*key) or 0
                if ordinal < last_ordinal:
                    warn(where, "out of document order")
                last_ordinal = max(last_ordinal, ordinal)

        for pi, para in enumerate(sec.paragraphs):
            pwhere = f"sections[{si}].paragraphs[{pi}] ({para.id})"
            check_entry(pwhere, para.id, para.says, para.basis)
            if para.planned:
                if para.line_start is not None or para.first_words:
                    error(pwhere, "a planned paragraph has no file, line_start or first_words")
                continue
            if para.line_start is None:
                error(pwhere, "an existing paragraph needs line_start")
                continue
            pkey = (para.file or "", para.line_start)
            found_p = paragraphs.get(pkey)
            if found_p is None:
                near = [
                    p.line_start
                    for p in scan.paragraphs
                    if p.file == pkey[0] and abs(p.line_start - pkey[1]) <= 10
                ]
                hint = f" (paragraphs there start at lines {near})" if near else ""
                error(pwhere, f"no paragraph starts at {pkey[0]}:{pkey[1]}{hint}")
                continue
            words = _collapse(para.first_words)
            if len(words) < FIRST_WORDS_MIN:
                error(pwhere, f"first_words needs at least {FIRST_WORDS_MIN} characters")
            elif not found_p.text.startswith(words[:100]):
                error(pwhere, f"first_words do not match; the paragraph starts {found_p.preview!r}")
            if found_p.marker_id:
                warn(pwhere, f"already linked to spec entry {found_p.marker_id!r}")
            if pkey in proposed_paragraphs:
                error(pwhere, "this paragraph is proposed twice")
            proposed_paragraphs.add(pkey)
            if not sec.planned and sec.heading is not None and found_p.section_heading is not None:
                if _collapse(sec.heading) != found_p.section_heading:
                    warn(pwhere, f"the source puts it under {found_p.section_heading!r}")
            ordinal = scan.ordinal(*pkey) or 0
            if ordinal < last_ordinal:
                warn(pwhere, "out of document order")
            last_ordinal = max(last_ordinal, ordinal)

    # --- questions
    for qi, question in enumerate(proposal.questions):
        for about in question.about:
            if about not in seen:
                error(f"questions[{qi}]", f"about unknown id {about!r}")

    # --- coverage: what the proposal says nothing about
    skipped = {(s.file, s.line_start) for s in proposal.skipped}
    for si, s in enumerate(proposal.skipped):
        if (s.file, s.line_start) not in paragraphs and (s.file, s.line_start) not in headings:
            warn(f"skipped[{si}]", f"no paragraph or heading starts at {s.file}:{s.line_start}")
    uncovered = [
        p
        for p in scan.paragraphs
        if not p.marker_id
        and (p.file, p.line_start) not in proposed_paragraphs
        and (p.file, p.line_start) not in skipped
    ]
    if uncovered:
        names = ", ".join(f"{p.file}:{p.line_start}" for p in uncovered[:MAX_LISTED])
        more = f" and {len(uncovered) - MAX_LISTED} more" if len(uncovered) > MAX_LISTED else ""
        warn(
            "coverage",
            f"{len(uncovered)} paragraph(s) neither proposed nor skipped: {names}{more}",
        )
    missing_headings = [
        h
        for h, adopted in view.sections
        if not adopted
        and (h.file, h.line) not in proposed_headings
        and (h.file, h.line) not in skipped
    ]
    if missing_headings:
        names = ", ".join(f"{h.heading!r}" for h in missing_headings[:MAX_LISTED])
        warn("coverage", f"{len(missing_headings)} heading(s) not proposed: {names}")
    return issues


def has_errors(issues: list[Issue]) -> bool:
    return any(i.severity == "error" for i in issues)


# --------------------------------------------------------------------------- markdown

_BASIS_TAG = {"stated": "stated", "intended": "intended", "inferred": "INFERRED", "open": "OPEN"}


def _basis_line(basis: Basis) -> str:
    refs = "; ".join(f"{r.file}:{r.line}" for r in basis.refs)
    note = f" {basis.note}" if basis.note else ""
    where = f" ({refs})" if refs else ""
    return f"[{_BASIS_TAG[basis.kind]}{where}]{note}"


def _fields_lines(fields: dict[str, str], indent: str) -> list[str]:
    return [f"{indent}- *{key}*: {value}" for key, value in fields.items() if value.strip()]


def render_markdown(proposal: SpecProposal) -> str:
    """The proposal as a document to read: outline, claims, questions."""
    out: list[str] = ["# Spec proposal", ""]
    meta = [m for m in (proposal.generated_at, proposal.git_sha[:12]) if m]
    if meta:
        out += [f"Read from the draft at {' · '.join(meta)}.", ""]
    if proposal.sources:
        out += ["Notes read for the authors' intent: " + ", ".join(proposal.sources), ""]
    counts = {kind: 0 for kind in _BASIS_TAG}
    for basis in _all_bases(proposal):
        counts[basis.kind] += 1
    out += [
        "Entries by basis: " + ", ".join(f"{counts[k]} {k}" for k in _BASIS_TAG),
        "(INFERRED is the agent's reading, check those first; OPEN ones have a question.)",
        "",
        "## Message",
        "",
        f"**{proposal.message.says}** {_basis_line(proposal.message.basis)}",
    ]
    out += _fields_lines(proposal.message.fields, "")
    if proposal.message.claims:
        out.append(f"- claims: {', '.join(proposal.message.claims)}")
    out += ["", "## Claims", ""]
    for claim in proposal.claims:
        out.append(f"- **{claim.id}** {claim.says} {_basis_line(claim.basis)}")
        out += _fields_lines(claim.fields, "  ")
    out += ["", "## Outline", ""]
    for sec in proposal.sections:
        where = "planned" if sec.planned else f"{sec.file}:{sec.line}"
        title = sec.heading or sec.id
        out.append(f"### {title} (`{sec.id}`, {where})")
        out.append("")
        out.append(f"Promise: {sec.says} {_basis_line(sec.basis)}")
        out += _fields_lines(sec.fields, "")
        if sec.claims:
            out.append(f"- claims: {', '.join(sec.claims)}")
        out.append("")
        for i, para in enumerate(sec.paragraphs, 1):
            pwhere = "planned" if para.planned else f"{para.file}:{para.line_start}"
            claims = f" — claims {', '.join(para.claims)}" if para.claims else ""
            out.append(f"{i}. `{para.id}` ({pwhere}) {para.says}{claims} {_basis_line(para.basis)}")
            out += _fields_lines(para.fields, "   ")
        out.append("")
    if proposal.questions:
        out += ["## Questions for the authors", ""]
        for q in proposal.questions:
            about = f" (about {', '.join(q.about)})" if q.about else ""
            why = f" — {q.why}" if q.why else ""
            out.append(f"- **{q.id}**{about}: {q.question}{why}")
        out.append("")
    if proposal.skipped:
        out += ["## Left without an entry", ""]
        out += [f"- {s.file}:{s.line_start}: {s.reason}" for s in proposal.skipped]
        out.append("")
    return "\n".join(out)


def _all_bases(proposal: SpecProposal) -> list[Basis]:
    bases = [proposal.message.basis] + [c.basis for c in proposal.claims]
    for sec in proposal.sections:
        bases.append(sec.basis)
        bases += [p.basis for p in sec.paragraphs]
    return bases


__all__ = [
    "PROPOSAL_NAME",
    "Issue",
    "ProposalLoadError",
    "SpecProposal",
    "check",
    "has_errors",
    "load_proposal",
    "proposal_path",
    "render_markdown",
    "skeleton_json",
]
