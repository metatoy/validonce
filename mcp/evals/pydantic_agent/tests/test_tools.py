# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Metatoy LLC
import os

import pytest
from tools import Confinement, edit_file, grep, list_files, read_file, write_file


@pytest.fixture
def c(tmp_path):
    work = tmp_path / "work"
    extra = tmp_path / "extra"
    outside = tmp_path / "outside"
    for d in (work, extra, outside):
        d.mkdir()
    (work / "a.txt").write_text("hello\nhello\nworld\n")
    (outside / "secret.txt").write_text("nope")
    return Confinement(work, [extra])


def test_read_inside(c):
    assert "world" in read_file(c, "a.txt")


def test_dotdot_escape(c):
    assert read_file(c, "../outside/secret.txt").startswith("ERROR")
    assert write_file(c, "../outside/x.txt", "x").startswith("ERROR")


def test_absolute_escape(c, tmp_path):
    assert read_file(c, str(tmp_path / "outside" / "secret.txt")).startswith("ERROR")
    assert write_file(c, "/etc/should-not-exist-validonce", "x").startswith("ERROR")


def test_symlink_escape(c, tmp_path):
    os.symlink(tmp_path / "outside", c.work / "link")
    assert read_file(c, "link/secret.txt").startswith("ERROR")
    assert write_file(c, "link/new.txt", "x").startswith("ERROR")
    assert not (tmp_path / "outside" / "new.txt").exists()


def test_extra_write_allowed_for_write_only(c, tmp_path):
    target = tmp_path / "extra" / "out.txt"
    assert not write_file(c, str(target), "ok").startswith("ERROR")
    assert target.read_text() == "ok"
    assert read_file(c, str(target)).startswith("ERROR")  # reads stay inside work


def test_edit_must_match_once(c):
    assert edit_file(c, "a.txt", "hello", "x").startswith("ERROR")  # twice
    assert edit_file(c, "a.txt", "nothing", "x").startswith("ERROR")  # zero
    assert edit_file(c, "a.txt", "world", "there") == "edited a.txt"
    assert "there" in (c.work / "a.txt").read_text()


def test_list_and_grep(c):
    assert "a.txt" in list_files(c)
    assert "a.txt:3:world" in grep(c, "wor")
    assert list_files(c, directory="..").startswith("ERROR")
