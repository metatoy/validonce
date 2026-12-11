# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Metatoy LLC
"""Confined file tools + sandboxed run_command for the eval agent.

Every path is resolved (symlinks followed) and must sit inside `work`; writes may also
go to the `extra_write` folders. Failures raise ToolError (a ModelRetry subclass would
also work, but plain strings returned to the model keep the transcript simple), so the
public functions return an "ERROR: ..." string instead of raising.
"""

from __future__ import annotations

import fnmatch
import os
import re
from dataclasses import dataclass, field
from pathlib import Path

MAX_READ = 200_000
MAX_LIST = 500
MAX_GREP = 200


class ToolError(Exception):
    pass


@dataclass
class Confinement:
    work: Path
    extra_write: list[Path] = field(default_factory=list)
    env: dict[str, str] = field(default_factory=dict)
    deadline: float | None = None  # time.monotonic() at which the whole run ends

    def __post_init__(self) -> None:
        self.work = Path(self.work).resolve()
        self.extra_write = [Path(p).resolve() for p in self.extra_write]

    @staticmethod
    def _inside(p: Path, root: Path) -> bool:
        return p == root or root in p.parents

    def resolve(self, path: str, *, write: bool = False) -> Path:
        raw = Path(path)
        if not raw.is_absolute():
            raw = self.work / raw
        # resolve() follows symlinks (also in parents of a not-yet-existing file),
        # so a symlink pointing out of the root is caught here.
        p = raw.resolve()
        roots = [self.work] + (self.extra_write if write else [])
        if not any(self._inside(p, r) for r in roots):
            raise ToolError(f"path {path!r} is outside the allowed folders")
        return p


def read_file(c: Confinement, path: str) -> str:
    try:
        p = c.resolve(path)
        if not p.is_file():
            raise ToolError(f"{path!r} is not a file")
        data = p.read_text(errors="replace")
        return data[:MAX_READ] + ("\n[truncated]" if len(data) > MAX_READ else "")
    except (ToolError, OSError) as e:
        return f"ERROR: {e}"


def write_file(c: Confinement, path: str, content: str) -> str:
    try:
        p = c.resolve(path, write=True)
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(content)
        return f"wrote {len(content)} chars to {path}"
    except (ToolError, OSError) as e:
        return f"ERROR: {e}"


def edit_file(c: Confinement, path: str, old: str, new: str) -> str:
    try:
        p = c.resolve(path, write=True)
        if not p.is_file():
            raise ToolError(f"{path!r} is not a file")
        text = p.read_text()
        n = text.count(old) if old else 0
        if n != 1:
            raise ToolError(f"old string must match exactly once, matched {n} times")
        p.write_text(text.replace(old, new, 1))
        return f"edited {path}"
    except (ToolError, OSError) as e:
        return f"ERROR: {e}"


def _walk(root: Path):
    for dp, dns, fns in os.walk(root):
        dns[:] = [d for d in dns if d not in (".git", "node_modules")]
        for f in fns:
            yield Path(dp) / f


def list_files(c: Confinement, pattern: str = "**/*", directory: str = ".") -> str:
    try:
        base = c.resolve(directory)
        out = []
        for f in _walk(base):
            rel = f.relative_to(base).as_posix()
            if (
                fnmatch.fnmatch(rel, pattern)
                or fnmatch.fnmatch(f.name, pattern)
                or pattern == "**/*"
            ):
                out.append(rel)
                if len(out) >= MAX_LIST:
                    break
        return "\n".join(sorted(out)) or "(no files)"
    except (ToolError, OSError) as e:
        return f"ERROR: {e}"


def grep(c: Confinement, regex: str, directory: str = ".", glob: str = "*") -> str:
    try:
        base = c.resolve(directory)
        rx = re.compile(regex)
        hits: list[str] = []
        for f in sorted(_walk(base)):
            if not fnmatch.fnmatch(f.name, glob):
                continue
            try:
                lines = f.read_text(errors="strict").splitlines()
            except (UnicodeDecodeError, OSError):
                continue
            for i, line in enumerate(lines, 1):
                if rx.search(line):
                    hits.append(f"{f.relative_to(base).as_posix()}:{i}:{line[:300]}")
                    if len(hits) >= MAX_GREP:
                        return "\n".join(hits) + "\n[truncated]"
        return "\n".join(hits) or "(no matches)"
    except (ToolError, OSError, re.error) as e:
        return f"ERROR: {e}"


def _clamp_timeout(c: Confinement, timeout_s: float) -> float:
    t = min(float(timeout_s), 600.0)
    if c.deadline is not None:
        import time  # noqa: PLC0415

        t = min(t, max(1.0, c.deadline - time.monotonic()))
    return t


def run_command(c: Confinement, command: str, timeout_s: float = 120.0) -> str:
    """Run a shell command in the OS sandbox (lazy import: sandbox.py is optional for tests)."""
    import sandbox  # noqa: PLC0415

    try:
        r = sandbox.run_command(
            command,
            cwd=c.work,
            write_dirs=[c.work, *c.extra_write],
            env=dict(c.env),
            timeout_s=_clamp_timeout(c, timeout_s),
        )
    except sandbox.SandboxUnavailable as e:
        return f"ERROR: sandbox unavailable: {e}"
    if r.denied:
        return f"DENIED: {r.denied}"
    head = "TIMED OUT\n" if r.timed_out else ""
    return f"{head}exit_code={r.exit_code}\n--- stdout ---\n{r.stdout}\n--- stderr ---\n{r.stderr}"


def make_toolset(c: Confinement):
    """Return a pydantic_ai FunctionToolset exposing the tools bound to `c`."""
    from pydantic_ai.toolsets import FunctionToolset  # noqa: PLC0415

    def read_file_(path: str) -> str:
        """Read a text file inside the project folder."""
        return read_file(c, path)

    def write_file_(path: str, content: str) -> str:
        """Create or overwrite a file inside the project folder."""
        return write_file(c, path, content)

    def edit_file_(path: str, old: str, new: str) -> str:
        """Replace one exact occurrence of `old` with `new` in a file (must match exactly once)."""
        return edit_file(c, path, old, new)

    def list_files_(pattern: str = "**/*", directory: str = ".") -> str:
        """List files under a folder matching a glob pattern."""
        return list_files(c, pattern, directory)

    def grep_(regex: str, directory: str = ".", glob: str = "*") -> str:
        """Search file contents with a regular expression."""
        return grep(c, regex, directory, glob)

    def run_command_(command: str, timeout_s: float = 120.0) -> str:
        """Run a shell command in a sandbox (no network; writes only in the project folder)."""
        return run_command(c, command, timeout_s)

    for fn, name in [
        (read_file_, "read_file"),
        (write_file_, "write_file"),
        (edit_file_, "edit_file"),
        (list_files_, "list_files"),
        (grep_, "grep"),
        (run_command_, "run_command"),
    ]:
        fn.__name__ = name
    return FunctionToolset([read_file_, write_file_, edit_file_, list_files_, grep_, run_command_])
