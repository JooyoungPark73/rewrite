"""The build tree: a copy of the paper that latexmk compiles in (decided 2026-12-09).

Every compile first brings `.rewrite/build/tree/` up to date with the paper folder, then runs
latexmk with the tree as its working directory and no `-output-directory`, exactly as the
author would run it by hand at the paper's root. Every tool then sees the paper laid out as
it expects: bibtex finds `\\bibliography{./bib/refs}`, xr finds `supp.aux` next to
`supp.tex`, makeglossaries finds `main.glo`, a paper's own latexmkrc rules work. Before,
latexmk ran in the paper's root with `-output-directory=.rewrite/build`, which split each
paper across two folders and broke every helper that assumed sources and generated files sit
together (bibtex was run inside the build folder; a latexmkrc rule wrote its files into the
paper's root). The paper folder itself never receives a generated file.

Because the tree has the paper's layout, a path relative to the tree is the repo-relative
path of the same source file: the log parser and SyncTeX treat the tree as "the repo" and
need no other mapping.

Sync rules:
- Copied: every file of the paper folder except `.git/`, `.rewrite/` and a few tool folders
  (EXCLUDED_DIRS), and files over MAX_FILE_BYTES (reported, not copied). Symlinks are
  followed (the tree gets the target's content), once per real directory.
- Only changed files are copied (size and mtime differ from the last sync, recorded in a
  manifest next to the tree), with their mtime kept.
- A source file deleted from the paper is deleted from the tree. A file the compile
  generated (main.aux, main.pdf, ...) is never in the manifest and so is never deleted:
  latexmk keeps its state between compiles.
- Paths that leave the paper folder (`\\input{../shared/x}`) cannot work: the tree's parent
  is `.rewrite/build/`, not the paper's. `escape_hint` explains a missing file of that kind.
"""

from __future__ import annotations

import json
import os
import shutil
import stat
from dataclasses import dataclass, field
from pathlib import Path

from app.repo import REWRITE_DIR

BUILD_REL = f"{REWRITE_DIR}/build"
TREE_REL = f"{BUILD_REL}/tree"
MANIFEST_NAME = "tree.manifest.json"  # in .rewrite/build/, outside the tree
EXCLUDED_DIRS = frozenset({".git", REWRITE_DIR, "node_modules", ".venv", "__pycache__"})
EXCLUDED_FILES = frozenset({".DS_Store"})
MAX_FILE_BYTES = 200 * 1024 * 1024


@dataclass
class TreeSync:
    tree: Path
    copied: int = 0
    removed: int = 0
    too_large: list[str] = field(default_factory=list)  # repo-relative paths not copied


def tree_dir(repo: Path) -> Path:
    return repo / TREE_REL


def _manifest_path(repo: Path) -> Path:
    return repo / BUILD_REL / MANIFEST_NAME


def _read_manifest(path: Path) -> dict[str, list[int]]:
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    files = data.get("files") if isinstance(data, dict) else None
    return files if isinstance(files, dict) else {}


def _source_files(repo: Path) -> dict[str, os.stat_result]:
    """Repo-relative posix path → stat (symlinks followed) of every file to mirror."""
    found: dict[str, os.stat_result] = {}
    seen_dirs: set[str] = set()
    for dirpath, dirnames, filenames in os.walk(repo, followlinks=True):
        real = os.path.realpath(dirpath)
        if real in seen_dirs:  # a symlink loop, or a second link to the same folder
            dirnames[:] = []
            continue
        seen_dirs.add(real)
        rel_dir = Path(dirpath).relative_to(repo)
        dirnames[:] = sorted(d for d in dirnames if d not in EXCLUDED_DIRS)
        for name in filenames:
            if name in EXCLUDED_FILES:
                continue
            try:
                st = os.stat(Path(dirpath) / name)  # follows symlinks
            except OSError:
                continue  # a dangling link
            if stat.S_ISREG(st.st_mode):
                found[(rel_dir / name).as_posix()] = st
    return found


def _remove(path: Path) -> None:
    if path.is_dir() and not path.is_symlink():
        shutil.rmtree(path, ignore_errors=True)
    else:
        path.unlink(missing_ok=True)


def sync_tree(repo: Path) -> TreeSync:
    """Bring `.rewrite/build/tree/` up to date with the paper folder; see the module doc."""
    repo = repo.resolve()
    tree = tree_dir(repo)
    tree.mkdir(parents=True, exist_ok=True)
    manifest_path = _manifest_path(repo)
    old = _read_manifest(manifest_path)
    result = TreeSync(tree=tree)

    new: dict[str, list[int]] = {}
    for rel, st in _source_files(repo).items():
        if st.st_size > MAX_FILE_BYTES:
            result.too_large.append(rel)
            continue
        signature = [st.st_size, st.st_mtime_ns]
        dest = tree / rel
        new[rel] = signature
        if old.get(rel) == signature and dest.is_file() and not dest.is_symlink():
            continue
        for parent in reversed(dest.relative_to(tree).parents[:-1]):
            if (tree / parent).exists() and not (tree / parent).is_dir():
                _remove(tree / parent)  # a file where the paper now has a folder
        dest.parent.mkdir(parents=True, exist_ok=True)
        if dest.exists() or dest.is_symlink():
            if dest.is_dir() and not dest.is_symlink():
                _remove(dest)  # a folder where the paper now has a file
        shutil.copy2(repo / rel, dest)  # follows a symlink, keeps the mtime
        result.copied += 1

    for rel in old.keys() - new.keys():
        dest = tree / rel
        if dest.is_file() or dest.is_symlink():
            dest.unlink(missing_ok=True)
            result.removed += 1

    manifest_path.write_text(json.dumps({"files": new}, sort_keys=True), encoding="utf-8")
    return result


def escape_hint(message: str) -> str | None:
    """An explanation for a missing-file error whose path leaves the paper folder."""
    if "../" not in message and "..\\" not in message:
        return None
    return (
        "rewrite compiles a copy of the paper in .rewrite/build/tree/, so a path that leaves "
        "the paper folder (../) is not found; move the file into the paper folder, or use an "
        "absolute path"
    )
