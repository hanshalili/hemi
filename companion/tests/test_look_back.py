import shutil
import subprocess
from pathlib import Path

import pytest


def test_hemi_finds_what_a_question_is_about_in_old_sessions() -> None:
    node = shutil.which("node")
    if node is None:
        pytest.skip("Node.js is not installed")
    tests = Path(__file__).with_name("look_back.test.mjs")
    result = subprocess.run([node, "--test", str(tests)], capture_output=True, text=True)
    assert result.returncode == 0, result.stdout + result.stderr
