import shutil
import subprocess
from pathlib import Path

import pytest


def test_claude_answers_only_the_owner_and_only_up_to_the_limit() -> None:
    node = shutil.which("node")
    if node is None:
        pytest.skip("Node.js is not installed")
    tests = Path(__file__).with_name("owner_claude.test.mjs")
    result = subprocess.run([node, "--test", str(tests)], capture_output=True, text=True)
    assert result.returncode == 0, result.stdout + result.stderr
