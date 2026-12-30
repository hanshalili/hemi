import shutil
import subprocess
from pathlib import Path

import pytest


def test_the_server_keeps_its_hard_stop_and_stores_nothing() -> None:
    node = shutil.which("node")
    if node is None:
        pytest.skip("Node.js is not installed")
    tests = Path(__file__).with_name("cloud_words.test.mjs")
    result = subprocess.run([node, "--test", str(tests)], capture_output=True, text=True)
    assert result.returncode == 0, result.stdout + result.stderr
