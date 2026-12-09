"""`rewrite` command line.

- `init <repo>`, `serve [--repo PATH] [--port N]`: set up and run the app.
- `skeleton <repo>`: the paper's headings and paragraphs as JSON, split exactly as the app
  splits them (read-only; for agents writing a spec proposal, see app/proposal.py).
- `proposal check <repo>` / `proposal show <repo>`: check `.rewrite/spec-proposal.json`
  against the paper, or print it as Markdown (read-only).
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

from app import __version__


def _cmd_init(args: argparse.Namespace) -> int:
    from app.repo import init_repo

    try:
        report = init_repo(Path(args.repo))
    except (NotADirectoryError, FileNotFoundError, OSError) as exc:
        print(f"rewrite init: {exc}", file=sys.stderr)
        return 1
    print(f"rewrite init: {report.repo.root}")
    for label, items in (("created", report.created), ("updated", report.updated)):
        for item in items:
            print(f"  {label:8} {item}")
    if not report.changed:
        print("  nothing to do; already initialised")
    return 0


def _cmd_serve(args: argparse.Namespace) -> int:
    import uvicorn

    from app.main import HOST, create_app, repo_from_env
    from app.repo import Repo

    repo_path: Path | None
    if args.repo:
        repo = Repo.at(args.repo)
        if not repo.is_initialized:
            print(
                f"rewrite serve: {repo.root} has no .rewrite/; "
                f"run `rewrite init {args.repo}` first",
                file=sys.stderr,
            )
            return 1
        repo_path = repo.root
    else:
        repo_path = repo_from_env()
    app = create_app(repo_path)
    # Loopback only: there is no auth, so the bind address is the security boundary.
    uvicorn.run(app, host=HOST, port=args.port, log_level=args.log_level)
    return 0


def _open_initialized(path: str, command: str):
    from app.repo import Repo

    repo = Repo.at(path)
    if not repo.is_initialized:
        print(
            f"rewrite {command}: {repo.root} has no .rewrite/; run `rewrite init {path}` first",
            file=sys.stderr,
        )
        return None
    return repo


def _cmd_skeleton(args: argparse.Namespace) -> int:
    import json

    from app import proposal

    repo = _open_initialized(args.repo, "skeleton")
    if repo is None:
        return 1
    print(json.dumps(proposal.skeleton_json(repo), indent=1, ensure_ascii=False))
    return 0


def _cmd_proposal(args: argparse.Namespace) -> int:
    from app import proposal

    repo = _open_initialized(args.repo, "proposal")
    if repo is None:
        return 1
    path = Path(args.file) if args.file else proposal.proposal_path(repo)
    try:
        loaded = proposal.load_proposal(path)
    except proposal.ProposalLoadError as exc:
        print(f"rewrite proposal: {exc}", file=sys.stderr)
        return 1
    if args.action == "show":
        print(proposal.render_markdown(loaded))
        return 0
    issues = proposal.check(repo, loaded)
    for issue in issues:
        print(issue)
    errors = sum(1 for i in issues if i.severity == "error")
    print(f"{errors} error(s), {len(issues) - errors} warning(s) in {path}")
    return 1 if errors else 0


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="rewrite", description="rewrite")
    parser.add_argument("--version", action="version", version=f"rewrite {__version__}")
    sub = parser.add_subparsers(dest="command", required=True)

    p_init = sub.add_parser("init", help="create .rewrite/ in a paper repo (idempotent)")
    p_init.add_argument("repo", help="path to the paper repo")
    p_init.set_defaults(func=_cmd_init)

    p_serve = sub.add_parser("serve", help="run the backend on 127.0.0.1")
    p_serve.add_argument("--repo", help="paper repo to open (default: $REWRITE_REPO)")
    p_serve.add_argument("--port", type=int, default=8000)
    p_serve.add_argument("--log-level", default="info")
    p_serve.set_defaults(func=_cmd_serve)

    p_skel = sub.add_parser("skeleton", help="print the paper's headings and paragraphs (JSON)")
    p_skel.add_argument("repo", help="path to the paper repo")
    p_skel.set_defaults(func=_cmd_skeleton)

    p_prop = sub.add_parser("proposal", help="check or show .rewrite/spec-proposal.json")
    p_prop.add_argument("action", choices=["check", "show"])
    p_prop.add_argument("repo", help="path to the paper repo")
    p_prop.add_argument("--file", help="a proposal file elsewhere (default: in .rewrite/)")
    p_prop.set_defaults(func=_cmd_proposal)
    return parser


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    return int(args.func(args))


if __name__ == "__main__":
    raise SystemExit(main())
