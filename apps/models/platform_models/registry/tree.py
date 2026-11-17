"""Tree hashing for the registry: one definition of "the sha256 of a directory", usable from Python and from a shell.

The tree hash of a directory is

    sha256( concatenation, in byte order of the relative path, of  "<sha256 of the file>  <relative path>\\n" )

which is exactly `sha256sum` output, so it can be recomputed without this code:

    cd DIR && find . -type f -printf '%P\\n' | LC_ALL=C sort | xargs -d '\\n' sha256sum | sha256sum

(for a directory whose hash rule excludes nothing; the excluded files are listed in the manifest of every registry row).

What a hash covers is a RULE, recorded in the registry row, never an accident of the walk:
  - lock and cache-control files are not data: every file or directory whose name starts with '.' is skipped (the library's
    `.<approach>.lock` files change when a process merely READS a fit), and so are '*.tmp' and '*.partial' (a write in progress),
    and `__pycache__`;
  - a rule may skip whole sub-directories (the central snapshot's `results/` is mutable output of the library; it is registered
    as its own row, and its fits as model_version rows);
  - a rule may be metadata-only (checkpoints, which are gigabytes of weights): the hash is then over "size:<bytes>  <path>" lines
    and nothing is read.
Symbolic links and special files inside a registered tree are an error: a registered directory must be self-contained.
"""
from __future__ import annotations

import hashlib
import os
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from pathlib import Path

CHUNK = 1 << 20


class TreeError(Exception):
    """A directory cannot be registered as it is (symlink, special file, unreadable)."""


@dataclass(frozen=True)
class Rule:
    """What a directory hash covers."""
    skip_dirs: tuple[str, ...] = ()          # posix paths relative to the directory root, skipped with everything below
    skip_dotfiles: bool = True
    skip_suffixes: tuple[str, ...] = (".tmp", ".partial")
    skip_dir_names: tuple[str, ...] = ("__pycache__",)
    metadata_only: bool = False

    def describe(self) -> dict:
        return {"skip_dirs": list(self.skip_dirs), "skip_dotfiles": self.skip_dotfiles, "skip_suffixes": list(self.skip_suffixes),
                "skip_dir_names": list(self.skip_dir_names), "metadata_only": self.metadata_only}


@dataclass(frozen=True)
class Entry:
    rel: str
    bytes: int
    mtime_ns: int
    sha256: str | None = None     # None when the rule is metadata-only


def sha256_file(path: str | os.PathLike) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        while True:
            b = fh.read(CHUNK)
            if not b:
                break
            h.update(b)
    return h.hexdigest()


def walk(root: str | os.PathLike, rule: Rule = Rule()) -> list[Entry]:
    """The files a rule covers, sorted by relative path (bytes), without hashing them."""
    root = Path(root)
    if not root.is_dir() or root.is_symlink():
        raise TreeError(f"{root} is not a real directory")
    out: list[Entry] = []
    skip = {s.strip("/") for s in rule.skip_dirs}

    def rec(d: Path, prefix: str) -> None:
        try:
            names = sorted(os.listdir(d), key=lambda n: n.encode("utf-8", "surrogateescape"))
        except OSError as e:
            raise TreeError(f"cannot list {d}: {e}") from e
        for name in names:
            rel = f"{prefix}{name}"
            p = d / name
            if "\n" in name:
                raise TreeError(f"{rel!r}: a newline in a file name cannot be hashed unambiguously")
            if p.is_symlink():
                raise TreeError(f"{rel}: symbolic link inside a registered tree")
            if p.is_dir():
                if (rule.skip_dotfiles and name.startswith(".")) or name in rule.skip_dir_names or rel in skip:
                    continue
                rec(p, rel + "/")
            elif p.is_file():
                if rule.skip_dotfiles and name.startswith("."):
                    continue
                if name.endswith(rule.skip_suffixes):
                    continue
                st = p.stat()
                out.append(Entry(rel=rel, bytes=st.st_size, mtime_ns=st.st_mtime_ns))
            else:
                raise TreeError(f"{rel}: not a regular file or directory")

    rec(root, "")
    out.sort(key=lambda e: e.rel.encode("utf-8", "surrogateescape"))
    return out


def hash_entries(root: str | os.PathLike, entries: list[Entry], workers: int = 4) -> list[Entry]:
    """The same entries with their file sha256 filled in (read in parallel; hashlib releases the GIL)."""
    root = Path(root)
    with ThreadPoolExecutor(max_workers=max(1, workers)) as ex:
        digests = list(ex.map(lambda e: sha256_file(root / e.rel), entries))
    return [Entry(e.rel, e.bytes, e.mtime_ns, d) for e, d in zip(entries, digests)]


def tree_sha256(entries: list[Entry], metadata_only: bool = False) -> str:
    h = hashlib.sha256()
    for e in sorted(entries, key=lambda e: e.rel.encode("utf-8", "surrogateescape")):
        if metadata_only:
            h.update(f"size:{e.bytes}  {e.rel}\n".encode("utf-8", "surrogateescape"))
        else:
            if e.sha256 is None:
                raise TreeError(f"{e.rel}: no file hash (hash_entries first)")
            h.update(f"{e.sha256}  {e.rel}\n".encode("utf-8", "surrogateescape"))
    return h.hexdigest()


def hash_tree(root: str | os.PathLike, rule: Rule = Rule(), workers: int = 4) -> tuple[str, list[Entry]]:
    """(tree sha256, entries) of a directory under a rule."""
    entries = walk(root, rule)
    if not rule.metadata_only:
        entries = hash_entries(root, entries, workers)
    return tree_sha256(entries, rule.metadata_only), entries
