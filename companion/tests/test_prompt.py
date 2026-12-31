import shutil
import subprocess
from pathlib import Path

import pytest


def test_a_prompt_is_written_within_the_hard_stop_and_a_session_can_be_saved() -> None:
    node = shutil.which("node")
    if node is None:
        pytest.skip("Node.js is not installed")
    tests = Path(__file__).with_name("prompt.test.mjs")
    result = subprocess.run([node, "--test", str(tests)], capture_output=True, text=True)
    assert result.returncode == 0, result.stdout + result.stderr
