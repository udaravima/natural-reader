import os
import shutil
import subprocess

import pytest

from scripts import doctor
from server.tests.startup_harness import REPO, make_project


@pytest.fixture
def setup(tmp_path, monkeypatch):
    monkeypatch.chdir(tmp_path)
    monkeypatch.setattr(doctor, "settings", lambda: {})
    monkeypatch.setattr(doctor, "probe", lambda cmd: b"docker" if cmd == "resolve_engine" else b"")
    monkeypatch.setattr(doctor.shutil, "which", lambda cmd: cmd)
    monkeypatch.setattr(doctor, "listening", lambda port: False)
    monkeypatch.setattr(doctor, "health", lambda port: {})


def test_idle_before_start_only(setup, capsys):
    assert doctor.diagnose(False) == 0
    assert "Quickstart creates" in capsys.readouterr().out
    assert doctor.diagnose(True) == 1


@pytest.mark.parametrize("database,loaded,result", [
    ("ok", True, 0), ("unavailable", True, 1), ("ok", False, 1)])
def test_health_components(setup, monkeypatch, database, loaded, result):
    def health(port):
        assert port == 8100
        return {"database": database, "model_loaded": loaded}

    monkeypatch.setattr(doctor, "settings", lambda: {"PORT": "8100"})
    monkeypatch.setattr(doctor, "health", health)
    assert doctor.diagnose(True) == result


def test_continue_after_missing_tools_and_invalid_config(setup, monkeypatch, capsys):
    monkeypatch.setattr(doctor, "settings", lambda: {
        "PORT": "private", "GOOGLE_APPLICATION_CREDENTIALS": "/missing/private"})
    monkeypatch.setattr(doctor, "probe", lambda cmd: None)
    monkeypatch.setattr(doctor.shutil, "which", lambda cmd: None)
    assert doctor.diagnose(False) == 1
    out = capsys.readouterr().out
    assert "private" not in out
    assert all(word in out for word in ("PORT", "Docker", "Node", "wget", "GOOGLE_APPLICATION"))


def test_cli_never_sources_env_or_prints_tool_output(tmp_path):
    proj = make_project(tmp_path)
    (proj / "scripts").mkdir()
    shutil.copy(REPO / "scripts/doctor.py", proj / "scripts")
    (proj / ".env").write_text('SESSION_SECRET=$(touch executed)\nPORT="secret-marker"\n')
    tools = tmp_path / "tools"
    tools.mkdir()
    for name in ("docker", "node", "npm"):
        binary = tools / name
        binary.write_text('#!/bin/sh\necho secret-marker >&2\necho v24.0.0\n')
        binary.chmod(0o755)
    before = set(proj.rglob("*"))
    result = subprocess.run([str(proj / "startup.sh"), "doctor"], cwd=tmp_path,
                            env={"CONTAINER_ENGINE": "docker", "PATH": f"{tools}:{os.environ['PATH']}"},
                            capture_output=True, text=True, timeout=15)
    assert result.returncode == 1
    assert "Set PORT" in result.stdout
    assert "secret-marker" not in result.stdout + result.stderr
    assert set(proj.rglob("*")) == before


def test_venv_missing_files(setup, monkeypatch, capsys):
    monkeypatch.setattr(doctor, "settings", lambda: {"BACKEND_RUNTIME": "venv"})
    assert doctor.diagnose(False) == 1
    out = capsys.readouterr().out
    assert "virtual environment" in out and "Kokoro assets" in out


def test_backend_port_collision(setup, monkeypatch, capsys):
    monkeypatch.setattr(doctor, "listening", lambda port: port == 8000)
    assert doctor.diagnose(False) == 1
    assert "No Natural Reader health response" in capsys.readouterr().out
