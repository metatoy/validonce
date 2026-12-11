# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Metatoy LLC
"""macOS sandbox-exec runner for agent shell commands (stdlib only).

Profile: network denied; file writes denied except the given write dirs, the
system temp folders, /dev/null and /dev/tty; reads allowed except credential
folders. The environment is used exactly as given, minus secret-looking names.
Fails closed: SandboxUnavailable when sandbox-exec is missing.
"""

from __future__ import annotations

import os
import re
import shutil
import signal
import subprocess
import tempfile
from dataclasses import dataclass
from pathlib import Path

SANDBOX_EXEC = "/usr/bin/sandbox-exec"
# None = defaults under the real home folder; tests set a list of Paths.
CREDENTIAL_DIRS: list | None = None
_DEFAULT_CREDENTIALS = (".ssh", "Library/Keychains", ".claude", ".aws", ".config")
_SECRET_NAME = re.compile(r"KEY|TOKEN|SECRET|PASSWORD", re.IGNORECASE)

_WRAPPERS = r"(?:(?:env|command|exec|xargs|nohup|time|builtin)\s+(?:(?:-\S+|\w+=\S*)\s+)*)*"
_CMD_START = r"(?:^|[;&|(`\n]|\$\()\s*(?:\w+=\S*\s+)*" + _WRAPPERS + r"(?:\S*/)?"
_DENY = [
    ("git push", re.compile(r"(?<![\w-])git\b[^;&|\n]*?\spush(?![\w-])", re.I)),
    ("git commit", re.compile(r"(?<![\w-])git\b[^;&|\n]*?\scommit(?![\w-])", re.I)),
    (
        "rm -rf",
        re.compile(
            r"(?<![\w-])rm\s+(?:-\S+\s+)*-(?:\w*r\w*f|\w*f\w*r)\w*(?=\s|$)|(?<![\w-])rm\s+(?:-\S+\s+)*-\w*[rR]\w*\s+(?:-\S+\s+)*-\w*f",
            re.I,
        ),
    ),
] + [
    (name, re.compile(_CMD_START + name + r"(?![\w.-])", re.I))
    for name in ("curl", "wget", "ssh", "security", "sudo")
]


class SandboxUnavailable(RuntimeError):
    """sandbox-exec is not usable on this machine; refuse to run unsandboxed."""


@dataclass
class CommandResult:
    exit_code: int | None
    stdout: str
    stderr: str
    timed_out: bool
    denied: str | None  # reason when the deny list blocked it (command not run)


def available() -> bool:
    """True when sandbox-exec exists and can run a trivial command."""
    if not os.path.exists(SANDBOX_EXEC):
        return False
    try:
        p = subprocess.run(
            [SANDBOX_EXEC, "-p", "(version 1)(allow default)", "/usr/bin/true"],
            capture_output=True,
            timeout=10,
        )
        return p.returncode == 0
    except (OSError, subprocess.SubprocessError):
        return False


def check_denied(command: str) -> str | None:
    for name, rx in _DENY:
        if rx.search(command):
            return "command blocked by deny list: " + name
    return None


def _real(p) -> str:
    return os.path.realpath(str(p))


def _q(p: str) -> str:
    return '"' + p.replace("\\", "\\\\").replace('"', '\\"') + '"'


def credential_dirs() -> list:
    if CREDENTIAL_DIRS is not None:
        return [Path(p) for p in CREDENTIAL_DIRS]
    home = Path.home()
    return [home / rel for rel in _DEFAULT_CREDENTIALS]


def build_profile(write_dirs, temp_dir) -> str:
    """Writes are allowed ONLY under write_dirs and temp_dir (+ a few /dev nodes)."""
    writable = {_real(d) for d in write_dirs}
    writable.add(_real(temp_dir))
    lines = [
        "(version 1)",
        "(allow default)",
        "(deny network*)",
        "(deny file-write*)",
        "(allow file-write*",
    ]
    lines += ["  (subpath %s)" % _q(p) for p in sorted(writable)]
    # /usr/bin/python3 (Xcode shim) writes an xcrun_db cache file straight into the darwin
    # user temp root, ignoring TMPDIR; without this it prints a warning. Matches only files
    # directly in that root, so eval scratch subfolders stay unwritable.
    lines.append('  (regex #"^/private/var/folders/[^/]+/[^/]+/T/xcrun_db(-[^/]*)?$")')
    lines += ['  (literal "/dev/null") (literal "/dev/tty") (literal "/dev/dtracehelper"))']
    creds = sorted({_real(c) for c in credential_dirs()})
    if creds:
        lines.append("(deny file-read*")
        lines += ["  (subpath %s)" % _q(p) for p in creds]
        lines.append(")")
    return "\n".join(lines) + "\n"


def _clean_env(env: dict, temp_dir: str) -> dict:
    out = {k: v for k, v in env.items() if not _SECRET_NAME.search(k)}
    for k in ("TMPDIR", "TMP", "TEMP"):
        out[k] = temp_dir
    out.setdefault("HOME", temp_dir)  # never the real home
    return out


def _text(b: bytes, limit: int) -> str:
    s = b.decode("utf-8", errors="replace")
    if len(s) > limit:
        return s[:limit] + "\n[output truncated: %d more characters]" % (len(s) - limit)
    return s


def run_command(
    command: str,
    *,
    cwd: Path,
    write_dirs: list,
    env: dict,
    timeout_s: float = 120.0,
    max_output: int = 64_000,
    temp_dir: Path | None = None,
) -> CommandResult:
    if not available():
        raise SandboxUnavailable(
            "sandbox-exec is not available; refusing to run commands unsandboxed"
        )
    reason = check_denied(command)
    if reason:
        return CommandResult(None, "", reason, False, reason)
    own_tmp = temp_dir is None
    tmp = str(temp_dir) if temp_dir is not None else tempfile.mkdtemp(prefix="vo-sbx-")
    try:
        profile = build_profile(list(write_dirs), tmp)
        proc = subprocess.Popen(
            [SANDBOX_EXEC, "-p", profile, "/bin/sh", "-c", command],
            cwd=str(cwd),
            env=_clean_env(env, _real(tmp)),
            stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            start_new_session=True,
        )
        timed_out = False
        try:
            out, err = proc.communicate(timeout=timeout_s)
        except subprocess.TimeoutExpired:
            timed_out = True
            try:
                os.killpg(proc.pid, signal.SIGKILL)
            except (ProcessLookupError, PermissionError):
                pass
            try:
                out, err = proc.communicate(timeout=5)
            except subprocess.TimeoutExpired:
                out, err = b"", b""
        return CommandResult(
            None if timed_out else proc.returncode,
            _text(out, max_output),
            _text(err, max_output),
            timed_out,
            None,
        )
    finally:
        if own_tmp:
            shutil.rmtree(tmp, ignore_errors=True)
