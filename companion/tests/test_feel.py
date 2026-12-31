import shutil
import subprocess
from pathlib import Path

import pytest


def test_the_drawer_follows_the_finger() -> None:
    node = shutil.which("node")
    if node is None:
        pytest.skip("Node.js is not installed")
    tests = Path(__file__).with_name("feel.test.mjs")
    result = subprocess.run([node, "--test", str(tests)], capture_output=True, text=True)
    assert result.returncode == 0, result.stdout + result.stderr
