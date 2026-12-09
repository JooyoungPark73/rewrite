# rewrite (instructions for Claude Code and Codex)

Read `PLAN.md` before doing anything. It is the source of truth for architecture,
file layout, data model and phase order. Do not redesign what it decides; if you
believe a decision is wrong, say so and stop rather than silently deviating.

## Current phase

All six phases are implemented, Linux-verified (2026-10-18) and run through their macOS
acceptance (2026-10-19). Phases 1, 2, 3 and 5 are macOS-verified (PLAN.md's definition of
done). Phase 4 and phase 6 each have two checks verified only in part (clipboard copy,
rewrite rejection from a live pass, triage flagging nothing trivial) and phase 5's git panel
was exercised against a local bare remote, not a real GitHub remote; see the
`### macOS acceptance 2026-10-19` tables in `.agents/scratch/phase-N-*.md`. Phase 7 (2026-10-20) adds drafting from the spec as a separate activity from review
(`prompts/drafts/`, `app/drafts.py`, the Draft dialog); phase 8 (2026-10-20) adds Revise:
author comments as findings and model rewrite proposals approved into `\aigen{...}` wrappers
(`app/revise.py`, `prompts/drafts/rewrite.md`); see `phase-7-drafting.md` and
`phase-8-revise.md`. Since 2026-10-26 runs have read-only tools instead of none (the author's
decision after seeing that figure PDFs could not reach the model): claude gets Read, Glob and
Grep, codex keeps its shell under the read-only sandbox, every prompt ends with a "Paper
files" section that also maps each PDF to a PNG the app renders with pypdfium2 into
`.rewrite/build/figures/` (`app/figures.py`; codex views images, not PDFs), the cache key
covers the paper files, and a run that calls a writing tool is killed. Since 2026-12-08 an agent can propose a spec for a half-written paper (`skills/spec-from-draft/`, `app/proposal.py`, `rewrite skeleton` / `rewrite proposal check|show`); it writes only `.rewrite/spec-proposal.json`, and the author accepts entries in the Spec tab (accept step not built yet; PLAN.md, decided 2026-12-08). The app covers Write, Revise and Review. The optional
Tauri wrap is not built. Briefs and per-phase status live in `.agents/scratch/`; the user-facing
workflow and prompt-set description is `docs/workflow.md`.
See "Build phases" in PLAN.md for the scope of each phase. Do not start phase N+1 work while phase N's manual checks are open.

## Conventions

- Backend: Python 3.12, FastAPI, `uv` for dependencies, `ruff` for lint/format,
  `pytest` for tests. Type hints everywhere; pydantic models at every boundary.
- Frontend: Vite + React + TypeScript, Tailwind + DaisyUI. The author does not
  write TypeScript, so keep the frontend conventional and well-commented.
- Everything per-paper lives in the paper repo under `.rewrite/`. Never write
  to `~/.config`, `~/.local` or any global path.
- `paper.json` is written only by the spec editor. No code path may write it
  from LLM output. Treat this as a hard invariant and add a test for it.
- LLM CLIs run with cwd `.rewrite/sandbox/`, read-only tools (the model may read the paper
  repo, figures included, never write; a run that tries to write is killed), prompt on stdin.
  Flags live in `config.toml`; verify them with `claude --help` and
  `codex exec --help` on this machine before hard-coding anything.
- Bind the server to `127.0.0.1` only.
- Before marking a phase done, run its manual checks from the phase brief and
  list which ones you could not verify yourself.

## Running

- `make start [REPO=<paper repo>]` / `make stop` / `make status`: the built UI served by the
  backend on 127.0.0.1:8765 (pid and log under `.run/`, gitignored). One server per paper: a second
  `make start REPO=...` gets the next free port (8766, ...) and its own browser tab; `make stop`
  stops every server, `REPO=`/`PORT=` one (logic in `scripts/server.sh`). Without REPO, macOS gets a
  Finder folder picker; the UI's Open dialog can also browse folders (`GET /api/fs/dirs`). `make dev REPO=...` runs
  the backend with `--reload` on :8000 and Vite on :5173. `make test` runs every suite.
- By hand — backend: `cd backend && uv run uvicorn app.main:app --reload`;
  frontend: `cd frontend && npm run dev`.
- Point the app at a paper repo: `make init REPO=<repo>` (or `rewrite init <repo>`) then open it in the UI.
