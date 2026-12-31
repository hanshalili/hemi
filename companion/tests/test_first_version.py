import shutil
import subprocess
from pathlib import Path

import pytest


def test_a_first_version_is_built_within_the_limits_and_sent_back_whole() -> None:
    node = shutil.which("node")
    if node is None:
        pytest.skip("Node.js is not installed")
    tests = Path(__file__).with_name("first_version.test.mjs")
    result = subprocess.run([node, "--test", str(tests)], capture_output=True, text=True)
    assert result.returncode == 0, result.stdout + result.stderr
