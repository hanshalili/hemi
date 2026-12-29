import json
import stat
import sys
from pathlib import Path
from typing import Any

import pytest

from hemi.app import App
from hemi.brainstorm import BadAnswer
from hemi.claude_code import ClaudeCode
from hemi.workshop import ClaudeError, Line, NotSignedIn

APP = {"title": "Trip", "style": "", "body": "<main></main>", "script": ""}


def stand_in(folder: Path, reply: dict[str, Any]) -> tuple[ClaudeCode, Path]:
    """A program that answers like Claude Code, and notes how it was called."""
    seen = folder / "seen.json"
    program = folder / "claude"
    program.write_text(
        f"#!{sys.executable}\n"
        "import json, os, sys\n"
        f"json.dump({{'args': sys.argv[1:], 'input': sys.stdin.read(), 'cwd': os.listdir('.')}}, "
        f"open({str(seen)!r}, 'w'))\n"
        f"print({json.dumps(reply)!r})\n"
    )
    program.chmod(program.stat().st_mode | stat.S_IXUSR)
    return ClaudeCode(str(program)), seen


def test_an_answer_comes_back_in_the_shape_hemi_asked_for(tmp_path: Path) -> None:
    claude, _ = stand_in(tmp_path, {"is_error": False, "structured_output": APP})
    assert claude.build("Build it.", None) == App(**APP)


def test_claude_code_gets_no_tools_keeps_no_history_and_sees_no_project(tmp_path: Path) -> None:
    claude, seen = stand_in(tmp_path, {"is_error": False, "structured_output": APP})
    claude.build("Build it.", "the last one had no title")
    call = json.loads(seen.read_text())
    args: list[str] = call["args"]
    assert args[args.index("--tools") + 1] == ""
    assert "--no-session-persistence" in args and "--print" in args
    assert args[args.index("--model") + 1] == "opus"
    assert call["cwd"] == []
    assert "the last one had no title" in call["input"]


def test_what_people_said_is_not_put_on_the_command_line(tmp_path: Path) -> None:
    reading: dict[str, Any] = {
        "ideas": [],
        "settled_in": None,
        "moved_on_in": None,
        "open_question_in": None,
    }
    claude, seen = stand_in(tmp_path, {"is_error": False, "structured_output": reading})
    claude.read([Line(number=0, speaker="Person 1", text="our secret plan")], {}, None)
    call = json.loads(seen.read_text())
    assert "secret" in call["input"] and "secret" not in " ".join(call["args"])
    assert call["args"][call["args"].index("--model") + 1] == "haiku"


def test_an_answer_of_the_wrong_shape_is_refused(tmp_path: Path) -> None:
    claude, _ = stand_in(tmp_path, {"is_error": False, "structured_output": {"title": "Trip"}})
    with pytest.raises(BadAnswer):
        claude.build("Build it.", None)


def test_not_being_signed_in_stops_hemi_with_what_to_do(tmp_path: Path) -> None:
    claude, _ = stand_in(
        tmp_path, {"is_error": True, "result": "Not logged in · Please run /login"}
    )
    with pytest.raises(NotSignedIn, match="Run `claude` once"):
        claude.build("Build it.", None)


def test_another_failure_can_be_tried_again(tmp_path: Path) -> None:
    claude, _ = stand_in(tmp_path, {"is_error": True, "result": "Usage limit reached"})
    with pytest.raises(ClaudeError) as caught:
        claude.build("Build it.", None)
    assert not isinstance(caught.value, NotSignedIn)


def test_a_mac_without_claude_code_is_told_how_to_get_it(tmp_path: Path) -> None:
    with pytest.raises(NotSignedIn, match="Install it"):
        ClaudeCode(str(tmp_path / "missing")).build("Build it.", None)
