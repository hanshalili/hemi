"""Stop Claude from committing recordings, voiceprints, memory databases or secrets.

.gitignore covers the ordinary case. This catches `git add -f` and files staged earlier.
"""

import json
import re
import subprocess
import sys
from pathlib import PurePosixPath

PRIVATE_SUFFIXES = {
    ".wav", ".opus", ".ogg", ".mp3", ".m4a", ".flac", ".pcm",
    ".db", ".sqlite", ".sqlite3", ".npy",
}  # fmt: skip


def is_private(path: str) -> bool:
    p = PurePosixPath(path)
    if p.name == ".env.example":
        return False
    return (
        p.suffix.lower() in PRIVATE_SUFFIXES
        or "data" in p.parts[:-1]
        or p.name == ".env"
        or p.name.startswith(".env.")
    )


def git_paths(cwd: str, *args: str) -> set[str]:
    out = subprocess.run(["git", *args, "-z"], cwd=cwd, capture_output=True, text=True, check=True)
    return {path for path in out.stdout.split("\0") if path}


def main() -> int:
    event = json.load(sys.stdin)
    command: str = event["tool_input"]["command"]
    if not re.search(r"\bgit\b.*\b(commit|push)\b", command, re.DOTALL):
        return 0

    root = subprocess.run(
        ["git", "rev-parse", "--show-toplevel"],
        cwd=event["cwd"], capture_output=True, text=True,
    )  # fmt: skip
    if root.returncode != 0:
        return 0

    # Tracked files too, because `git commit -a` stages them after this hook has run.
    top = root.stdout.strip()
    paths = git_paths(top, "diff", "--cached", "--name-only", "--diff-filter=d")
    paths |= git_paths(top, "ls-files")
    private = sorted(filter(is_private, paths))
    if private:
        print(
            "Blocked: these files can hold recordings, voiceprints, memories or secrets: "
            + ", ".join(private)
            + ". Unstage them with `git rm --cached <file>`.",
            file=sys.stderr,
        )
        return 2
    if re.search(r"\badd\b[^&|;]*\s(-\w*f\w*|--force)\b", command):
        print(
            "Blocked: run `git add -f` on its own, so the files can be checked before a commit.",
            file=sys.stderr,
        )
        return 2
    return 0


if __name__ == "__main__":
    sys.exit(main())
