import json
import subprocess
import sys
from pathlib import Path

import pytest

HOOK = Path(__file__).parents[2] / ".claude" / "hooks" / "block_private_commits.py"


def git(repo: Path, *args: str) -> None:
    subprocess.run(["git", *args], cwd=repo, check=True, capture_output=True)


@pytest.fixture
def repo(tmp_path: Path) -> Path:
    git(tmp_path, "init")
    return tmp_path


def stage(repo: Path, name: str) -> None:
    path = repo / name
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text("x")
    git(repo, "add", "-f", name)


def run_hook(cwd: Path, command: str) -> int:
    event = json.dumps({"tool_input": {"command": command}, "cwd": str(cwd)})
    return subprocess.run(
        [sys.executable, str(HOOK)], input=event, text=True, capture_output=True
    ).returncode


@pytest.mark.parametrize(
    "name",
    [
        "talk.wav",
        "companion/data/notes.txt",
        "memory.sqlite3",
        ".env",
        ".env.local",
        "voices/m.npy",
    ],
)
def test_private_files_cannot_be_committed(repo: Path, name: str) -> None:
    stage(repo, name)
    assert run_hook(repo, "git commit -m x") == 2


def test_ordinary_files_can_be_committed(repo: Path) -> None:
    stage(repo, "src/app.py")
    stage(repo, ".env.example")
    assert run_hook(repo, "git commit -m x") == 0


def test_check_covers_the_whole_repo_from_a_subfolder(repo: Path) -> None:
    stage(repo, "talk.wav")
    stage(repo, "src/app.py")
    assert run_hook(repo / "src", "git commit -m x") == 2


def test_force_add_and_commit_in_one_command_is_blocked(repo: Path) -> None:
    assert run_hook(repo, "git add -f talk.wav && git commit -m x") == 2


def test_other_commands_are_ignored(repo: Path) -> None:
    stage(repo, "talk.wav")
    assert run_hook(repo, "git status") == 0
