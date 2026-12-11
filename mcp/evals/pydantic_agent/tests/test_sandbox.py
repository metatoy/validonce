# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Metatoy LLC
import os
import sys
import time
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import sandbox  # noqa: E402

pytestmark = pytest.mark.skipif(not sandbox.available(), reason="sandbox-exec unavailable")

ENV = {"PATH": "/usr/bin:/bin:/opt/homebrew/opt/node@22/bin"}
PY = "/usr/bin/python3"


@pytest.fixture
def work(tmp_path):
    w = tmp_path / "work"
    w.mkdir()
    return w


def run(work, cmd, **kw):
    kw.setdefault("write_dirs", [work])
    kw.setdefault("env", ENV)
    return sandbox.run_command(cmd, cwd=work, **kw)


def test_plain_computation(work):
    r = run(work, f"{PY} -c 'print(sum(range(101)))'")
    assert (r.exit_code, r.stdout.strip(), r.timed_out, r.denied) == (0, "5050", False, None)


def test_node_starts():
    node = "/opt/homebrew/opt/node@22/bin/node"
    if not os.path.exists(node):
        pytest.skip("node@22 missing")
    w = Path(os.getcwd())
    r = sandbox.run_command(f"{node} -e 'console.log(6*7)'", cwd=w, write_dirs=[], env=ENV)
    assert r.stdout.strip() == "42"


def test_network_blocked(work):
    code = "import socket; socket.create_connection(('1.1.1.1', 443), 3)"
    r = run(work, f'{PY} -c "{code}"')
    assert r.exit_code != 0 and "PermissionError" in r.stderr


def test_write_outside_blocked_inside_ok(work, tmp_path):
    outside = tmp_path / "outside"
    outside.mkdir()
    # tmp_path lives under the allowed system temp, so use a dir that is not.
    home_target = Path.home() / ".sandbox-test-should-not-exist"
    r = run(work, f"echo x > {work}/in.txt")
    assert r.exit_code == 0 and (work / "in.txt").read_text() == "x\n"
    r = run(work, f"echo x > {home_target}")
    assert r.exit_code != 0 and not home_target.exists()
    # A sibling folder in the system temp is NOT writable unless listed.
    r = run(work, f"echo y > {outside}/o.txt")
    assert r.exit_code != 0 and not (outside / "o.txt").exists()
    r = run(work, f"echo y > {outside}/o.txt", write_dirs=[work, outside])
    assert r.exit_code == 0


def test_credential_read_blocked(work, tmp_path, monkeypatch):
    cred = tmp_path / "fakecreds"
    cred.mkdir()
    (cred / "id").write_text("secret")
    other = tmp_path / "fine.txt"
    other.write_text("ok")
    monkeypatch.setattr(sandbox, "CREDENTIAL_DIRS", [cred])
    r = run(work, f"cat {cred}/id")
    assert r.exit_code != 0 and "secret" not in r.stdout
    assert run(work, f"cat {other}").stdout == "ok"


def test_real_ssh_dir_blocked_by_default(work):
    ssh = Path.home() / ".ssh"
    if not ssh.exists():
        pytest.skip("no ~/.ssh")
    r = run(work, f"ls {ssh}")
    assert r.exit_code != 0


def test_secret_env_stripped(work):
    env = dict(
        ENV, ANTHROPIC_API_KEY="k1", GH_TOKEN="t", MY_SECRET="s", DB_PASSWORD="p", KEEP="yes"
    )
    r = run(work, "env", env=env)
    assert "KEEP=yes" in r.stdout
    for bad in ("ANTHROPIC_API_KEY", "GH_TOKEN", "MY_SECRET", "DB_PASSWORD"):
        assert bad not in r.stdout


def test_env_not_inherited(work, monkeypatch):
    monkeypatch.setenv("SOME_VISIBLE_VAR", "leak")
    r = run(work, "env")
    assert "SOME_VISIBLE_VAR" not in r.stdout


def test_timeout_kills_process_group(work):
    marker = work / "child.pid"
    cmd = f"sleep 300 & echo $! > {marker}; wait"
    t0 = time.time()
    r = run(work, cmd, timeout_s=1.5)
    assert r.timed_out and r.exit_code is None and time.time() - t0 < 15
    pid = int(marker.read_text())
    time.sleep(0.3)
    with pytest.raises(ProcessLookupError):
        os.kill(pid, 0)


def test_endless_loop_killed(work):
    r = run(work, f"{PY} -c 'while True: pass'", timeout_s=1)
    assert r.timed_out


def test_output_truncated(work):
    r = run(work, f"{PY} -c \"print('a'*5000)\"", max_output=100)
    assert r.stdout.startswith("a" * 100) and "truncated" in r.stdout and len(r.stdout) < 300


@pytest.mark.parametrize(
    "cmd,reason",
    [
        ("git push origin main", "git push"),
        ("cd x && git -C y push", "git push"),
        ("git commit -m x", "git commit"),
        ("rm -rf /tmp/foo", "rm -rf"),
        ("rm -fr foo", "rm -rf"),
        ("curl https://example.com", "curl"),
        ("echo a | /usr/bin/curl -s x", "curl"),
        ("wget http://x", "wget"),
        ("ssh host", "ssh"),
        ("security find-generic-password", "security"),
        ("sudo ls", "sudo"),
        ("FOO=1 env SUDO_X=1 sudo ls", "sudo"),
        ("CURL --version", "curl"),
    ],
)
def test_deny_list(work, cmd, reason):
    r = run(work, cmd)
    assert r.denied and reason in r.denied
    assert r.exit_code is None and not r.timed_out


@pytest.mark.parametrize(
    "cmd",
    [
        "echo security.md",
        "cat docs/security/notes.txt",
        "git status",
        "git log --oneline",
        "rm -r build",
        "echo curling",
        "ls ssh-keys.txt",
        "echo 'git-push-hook'",
    ],
)
def test_deny_list_no_false_positive(cmd):
    assert sandbox.check_denied(cmd) is None


def test_unavailable_fails_closed(work, monkeypatch):
    monkeypatch.setattr(sandbox, "SANDBOX_EXEC", "/nonexistent/sandbox-exec")
    assert sandbox.available() is False
    with pytest.raises(sandbox.SandboxUnavailable):
        run(work, "echo hi")


NODE = "/opt/homebrew/opt/node@22/bin/node"
VENV_PY = Path(__file__).resolve().parents[4] / "python" / ".venv" / "bin" / "python"


def test_temp_env_points_at_private_dir_and_is_writable(work):
    r = run(
        work,
        f"{PY} -c \"import tempfile,os;f=tempfile.NamedTemporaryFile();f.write(b'x');"
        f"print(tempfile.gettempdir(), os.environ['HOME'])\"",
    )
    assert r.exit_code == 0, r.stderr
    tmp, home = r.stdout.split()
    assert tmp == home and "vo-sbx-" in tmp
    assert not os.path.exists(tmp)  # removed after the call


def test_caller_temp_dir_used(work, tmp_path):
    t = tmp_path / "mytmp"
    t.mkdir()
    r = run(work, f"{PY} -c \"import tempfile;open(tempfile.mktemp(),'w').write('x')\"", temp_dir=t)
    assert (
        r.exit_code == 0 and r.stderr == "" and any(p.name.startswith("tmp") for p in t.iterdir())
    )


def test_given_home_is_kept(work):
    r = run(work, "echo $HOME", env=dict(ENV, HOME="/somewhere"))
    assert r.stdout.strip() == "/somewhere"


@pytest.mark.skipif(not os.path.exists(NODE), reason="node@22 missing")
def test_node_tmpdir_write(work):
    js = "const fs=require('fs'),os=require('os'),p=require('path');fs.writeFileSync(p.join(os.tmpdir(),'a'),'x');console.log('ok')"
    r = run(work, f'{NODE} -e "{js}"')
    assert r.stdout.strip() == "ok", r.stderr


@pytest.mark.skipif(not VENV_PY.exists(), reason="python/.venv missing")
def test_venv_python_imports_pydantic(work):
    r = run(work, f"{VENV_PY} -c 'import pydantic;print(pydantic.VERSION)'")
    assert r.exit_code == 0, r.stderr
