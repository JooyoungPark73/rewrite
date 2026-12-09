---
name: spec-from-draft
description: Propose a rewrite spec (paper.json) for a half-written paper by reading its draft and the authors' notes. Writes .rewrite/spec-proposal.json for the author to accept entry by entry in rewrite's Spec tab; never writes paper.json or the .tex. Use when joining a paper that already has text but an empty or partial spec.
---

# Spec from draft

You are helping someone who is joining a paper that is already partly written. They need
rewrite's spec: the paper's message, its claims with evidence and scope, each section's
promise and each paragraph's local message and function. You read the draft and the
authors' own notes and **propose** that spec. The author accepts, edits or rejects each
entry in the Spec tab; only then does it become the spec.

The spec records what the authors *mean* the paper to say, so the review passes can check
the text against it. A spec that only paraphrases the text is useless for that. Your most
valuable output is therefore the difference between what the text says, what the authors'
notes say they intend, and what nothing settles, plus the questions that would settle it.

## Hard rules

- Write exactly two files: `.rewrite/spec-proposal.json` and `.rewrite/spec-proposal.md`.
  Never write `paper.json`, any `.tex`, any `% @p` marker, or anything else.
- Never invent evidence. A claim's `evidence` names what the paper (or its notes) actually
  has: a table or figure label, an experiment, a citation. If there is none yet, say so in
  `evidence` ("none yet: needs X"). Never state a claim more strongly than its evidence.
- Every entry has a `basis`, honestly:
  - `stated`: the draft says it; `refs` quote the sentence.
  - `intended`: the authors' notes say it (plan or outline files, README, `%` comments,
    `\todo{}`, review or rebuttal notes); `refs` quote it.
  - `inferred`: your reading, stated nowhere. Fine, but say so.
  - `open`: the sources disagree or say nothing. Propose your best guess and add a
    question to `questions` whose `about` lists this entry's id.
  - `inferred` may carry `refs` to what the reading rests on; a `note` alone is fine.
- **Stale notes.** Notes go out of date. When a note is older than the draft text it
  disagrees with (its date, or `git log --format='%ad %s' -- <file>`), and the draft has
  clearly moved on (a redesign, a dropped experiment), follow the draft: basis `stated`,
  and say in `basis.note` what the note had and that it is superseded (quoting the note in
  `refs` too is fine, as a record). Dates written inside a note or a `%` comment count;
  they are often the only dates there are when the whole draft came in one Overleaf commit. The entry is `open`
  only when the disagreement is live: both sources are current, or you cannot tell which
  is newer. Quote both in `refs` then.
- **Quotes** are verbatim from the raw source file (LaTeX and all, not the rendered text),
  short (one clause or sentence), with the line they start on. The check collapses
  whitespace and looks from 3 lines before `line` to 15 after; a quote must not run across
  a `%` comment line, since that line's text is part of what it is matched against.

## Steps

`RW` below is `scripts/rw` in this skill's folder; it runs the rewrite checkout's CLI.
`PAPER` is the paper repo (it has `.rewrite/` and `paper.json`).

1. **Skeleton.** `RW skeleton PAPER` prints the headings and paragraphs exactly as rewrite
   splits them, the labels, and `used_ids` (ids you must not reuse). A paragraph is named
   by `file`, `line_start` and its `first_words`; copy those three from this output.
   Paragraphs with a `marker_id`, and headings with an `adopted_id`, are already in the spec:
   leave them out, but read `paper.json` so your entries fit around them. The skeleton
   counts any non-blank run of lines as a paragraph, so macro definitions, generated
   blocks and TikZ code show up too, sometimes under the wrong `section_heading` (a
   macro block before a `\section` is filed under the previous one); those go in `skipped`.
2. **Intent sources.** Look for the authors' notes before reading the draft closely:
   `README*`, `plan/`, `notes/`, outline or contribution files, review and rebuttal notes,
   `%` comments and `\todo`s in the `.tex` (co-authors' comments and replaced wording kept
   in comments are often the richest source). List what you used in `sources`: file paths,
   or a short description for comments (`"% comments in sections/*.tex (co-author notes, replaced wording)"`).
   Check each note's date against the draft's (see "Stale notes").
3. **Read the draft** in document order, all of it, plus the figures' and tables' captions.
4. **Top down**, the order the spec is meant to be written in:
   - `message`: `says` is the paper's one-sentence takeaway; `fields.problem`, `stakes`
     (why it matters), `thesis` (the argument in one or two sentences). Link the central
     claims in `claims`.
   - `claims`: the contributions and the findings the paper rests on, typically 4 to 10.
     `says` is the claim at the strength the evidence supports; `fields.evidence` the
     labels and experiments behind it; `fields.scope` where it holds (settings, models,
     data). `sentence` is the one sentence of the draft that states it, if any.
   - `sections`, one per `\section` and `\subsection` in order (the spec has no nesting:
     subsections are sections too). `says` is the promise the section makes to the reader
     ("Shows that ..., so that ..."), not a description of its contents.
     `fields.figure_story` names the section's figures and tables by label (`fig:pipeline`) and
     what each must show. The abstract has no heading: make it a section with no `file`,
     `line` or `heading`, holding the abstract's paragraph(s).
   - `paragraphs` inside each section: `says` is the paragraph's local message, the one
     point it must deliver, as a claim ("X does Y because Z"), never "This paragraph
     discusses X". `fields.function` is its job in the argument (motivate, define, position
     against prior work, give evidence for c3, bridge to the method, ...). Link the claims
     it argues. A paragraph doing two jobs gets both in `function`; one question may cover
     all such paragraphs (`about` lists them).
   - Missing parts: when the intro, the outline or the notes promise something the draft
     lacks (an experiment section, a limitations paragraph), add a planned section or
     paragraph (no `file`, `line_start` or `first_words`) with basis `intended` or `open`,
     unless a later source says it was dropped or moved (to the supplement, say).
5. **Skip** what has no argument to carry (TikZ code or macro blocks the scanner counted
   as paragraphs, a mandatory statement): list it in `skipped` with a reason. A heading
   with nothing to argue (an LLM-usage statement) is skipped the same way, with its
   heading line as `line_start`.
6. **Questions** for the authors, the ones whose answers change the spec: the paper's
   real message when the abstract and intro differ, a claim the evidence does not yet
   carry, a section whose job is unclear. Each has `about` (entry ids) and `why` (what
   the answer changes). Fewer, sharper questions beat many.
7. **Write** `.rewrite/spec-proposal.json` (format below), then run
   `RW proposal check PAPER` and fix every error. Warnings: fix the ones that are your
   mistakes (a quote not found, wrong order); the rest (an uncovered paragraph you meant
   to skip) belong in `skipped` or are fine.
8. `RW proposal show PAPER > PAPER/.rewrite/spec-proposal.md` (it prints the counts by
   basis at the top). Tell the user those counts, the questions, the biggest disagreements
   you found (they live in the `open` entries, their questions and the `basis.note`s of
   superseded notes; there is no separate field), and that entries are accepted in the
   Spec tab.

## Ids

Letters, digits, `-`, `_`, `.`, `:`; unique; not in `used_ids`. The message has no `id`
field; refer to it as `message` in a question's `about`. Use readable ones: claims
`c1`, `c2`, ...; sections by role (`intro`, `method`, `exp-setup`); paragraphs
`p-<section>-<n>` (`p-intro-3`). Questions `q1`, `q2`, ...

## Format of `.rewrite/spec-proposal.json`

```json
{
  "version": 1,
  "generated_at": "2026-12-08T14:00:00",
  "git_sha": "<git rev-parse HEAD of the paper repo>",
  "sources": ["plan/02_OUTLINE.md", "README.md"],
  "message": {
    "says": "One sentence: the paper's takeaway.",
    "fields": {"problem": "...", "stakes": "...", "thesis": "..."},
    "claims": ["c1", "c2"],
    "basis": {"kind": "stated", "refs": [{"file": "main.tex", "line": 21, "quote": "..."}], "note": ""}
  },
  "claims": [
    {
      "id": "c1",
      "says": "...",
      "fields": {"evidence": "tab:latency (median and p99 rows); fig:pipeline", "scope": "..."},
      "sentence": {"file": "sections/intro.tex", "line": 22, "quote": "..."},
      "basis": {"kind": "stated", "refs": [{"file": "sections/intro.tex", "line": 22, "quote": "..."}]}
    }
  ],
  "sections": [
    {
      "id": "abstract", "says": "...", "basis": {"kind": "inferred", "note": "..."},
      "paragraphs": [
        {"id": "p-abstract", "file": "main.tex", "line_start": 22,
         "first_words": "Serverless platforms hide cold-start latency by keeping",
         "says": "...", "fields": {"function": "..."}, "claims": ["c1"],
         "basis": {"kind": "stated", "refs": [{"file": "main.tex", "line": 22, "quote": "..."}]}}
      ]
    },
    {
      "id": "intro", "file": "sections/intro.tex", "line": 1, "heading": "Introduction",
      "says": "...", "fields": {"figure_story": "fig:overview shows ..."}, "claims": [],
      "basis": {"kind": "intended", "refs": [{"file": "plan/02_OUTLINE.md", "line": 12, "quote": "..."}]},
      "paragraphs": []
    }
  ],
  "questions": [
    {"id": "q1", "about": ["message", "c2"], "question": "...", "why": "..."}
  ],
  "skipped": [
    {"file": "fig/overview.tex", "line_start": 11, "reason": "TikZ code of the overview figure"}
  ]
}
```

Allowed `fields` keys: message `problem`, `stakes`, `thesis`; claim `evidence`, `scope`;
section `figure_story`; paragraph `function`. `first_words`: any prefix of at least 20
characters of the skeleton's `first_words` (that is the paragraph's text with comments
stripped and spaces collapsed, so it may differ from the raw `.tex`; the skeleton cuts it
at 100 characters, mid-word or not).

## Style of the entries

Write the way the authors would want their own spec written: plain, specific, in the
paper's terms. Name figures, tables and sections by label, never by number.

`says` is one short sentence, about 30 words or fewer: the point, not the numbers (the
check warns above 40; anything it warns about must be shortened). Numbers,
test names and sample sizes go in `evidence`; conditions in `scope`; where the proposal
got it from and what is unsettled in `basis.note`. A caveat that sets the claim's strength
stays in `says`, briefly:

- Too long: "On a trace of 1,200 production functions, Prefetch cuts median cold-start
  latency by 3.1x relative to on-demand snapshot restore and uses 62% less memory than a
  warm pool with the same tail latency, but gains nothing for functions invoked once, so ..."
- Right: "Prefetch makes snapshot restore fast enough to replace warm pools, except for
  functions invoked only once." (evidence: tab:latency, 3.1x median, 62% less memory,
  1,200 functions; scope: one production trace, functions with a prior invocation.)

Paragraphs and sections have no evidence field: leave their numbers out (the claims they
link carry them). A section's promise, within the limit: "Shows that the working set
predicted from past invocations is stable enough to prefetch, so the latency results can be
trusted beyond the measured trace." (Not: a summary of each subsection.)

The message's `says` is the takeaway a reader should leave with, in one plain sentence;
its fields carry the rest.
