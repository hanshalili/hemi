import shutil
import subprocess
from pathlib import Path

import pytest


def test_a_session_is_summed_up_and_each_step_has_a_prompt() -> None:
    node = shutil.which("node")
    if node is None:
        pytest.skip("Node.js is not installed")
    tests = Path(__file__).with_name("sum.test.mjs")
    result = subprocess.run([node, "--test", str(tests)], capture_output=True, text=True)
    assert result.returncode == 0, result.stdout + result.stderr
