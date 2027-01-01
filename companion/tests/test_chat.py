import shutil
import subprocess
from pathlib import Path

import pytest


def test_the_written_chat_answers_within_its_share_and_can_be_put_back() -> None:
    node = shutil.which("node")
    if node is None:
        pytest.skip("Node.js is not installed")
    tests = Path(__file__).with_name("chat.test.mjs")
    result = subprocess.run([node, "--test", str(tests)], capture_output=True, text=True)
    assert result.returncode == 0, result.stdout + result.stderr
