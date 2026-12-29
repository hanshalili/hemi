"""Format a companion Python file after Claude edits it, and report lint errors back to Claude."""

import json
import os
import subprocess
import sys
from pathlib import Path


def main() -> int:
    path: str = json.load(sys.stdin)["tool_input"]["file_path"]
    companion = Path(os.environ["CLAUDE_PROJECT_DIR"], "companion")
    if not path.endswith(".py") or not Path(path).is_relative_to(companion):
        return 0
    subprocess.run(["ruff", "format", "--quiet", path], check=False)
    lint = subprocess.run(["ruff", "check", "--quiet", path], capture_output=True, text=True)
    if lint.returncode != 0:
        print(lint.stdout + lint.stderr, file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    sys.exit(main())
