"""Ask Claude through the Claude Code program, which uses the owner's Claude plan.

Nothing is billed by use. It counts against the plan's limits instead, and the plan's privacy
settings apply to what is sent.
"""

import json
import subprocess
import tempfile
from typing import Any, cast

from pydantic import BaseModel, ValidationError

from hemi.brainstorm import BadAnswer
from hemi.claude import BUILDER, READER, Prompted, with_problem
from hemi.workshop import ClaudeError, NotSignedIn

MODELS = {READER: "haiku", BUILDER: "opus"}
TIMEOUT = 15 * 60
INSTALL = "Install it with `curl -fsSL https://claude.ai/install.sh | bash`, then run `claude`."


class ClaudeCode(Prompted):
    def __init__(self, program: str = "claude") -> None:
        self._program = program

    def _ask[T: BaseModel](
        self, model: str, system: str, request: str, problem: str | None, answer: type[T]
    ) -> T:
        command = [
            self._program,
            "--print",
            "--model", MODELS[model],
            "--system-prompt", system,
            "--json-schema", json.dumps(answer.model_json_schema()),
            "--output-format", "json",
            # Claude only answers. With no tools, nothing said in the conversation can make it act.
            "--tools", "",
            "--disable-slash-commands",
            # What people said must not be left in Claude Code's history on disk.
            "--no-session-persistence",
        ]  # fmt: skip
        # An empty folder, so that no project's instructions or files come along.
        with tempfile.TemporaryDirectory() as empty:
            try:
                done = subprocess.run(
                    command,
                    input=with_problem(request, problem),
                    capture_output=True,
                    text=True,
                    cwd=empty,
                    timeout=TIMEOUT,
                )
            except FileNotFoundError as error:
                raise NotSignedIn(f"Claude Code is not on this computer. {INSTALL}") from error
            except subprocess.TimeoutExpired as error:
                raise ClaudeError("Claude Code took too long to answer.") from error
        try:
            result = cast(dict[str, Any], json.loads(done.stdout))
        except json.JSONDecodeError as error:
            raise ClaudeError(f"Claude Code stopped with code {done.returncode}.") from error
        if result.get("is_error"):
            # This text comes from Claude Code itself, not from Claude, so it quotes nobody.
            said = str(result.get("result", ""))[:200]
            if "sign" in said.lower() or "log" in said.lower() or "authenticat" in said.lower():
                raise NotSignedIn(f"Claude Code is not signed in. Run `claude` once. ({said})")
            raise ClaudeError(f"Claude Code could not answer. ({said})")
        try:
            if "structured_output" in result:
                return answer.model_validate(result["structured_output"])
            return answer.model_validate_json(str(result.get("result", "")))
        except ValidationError as error:
            raise BadAnswer("It did not match the schema.") from error
