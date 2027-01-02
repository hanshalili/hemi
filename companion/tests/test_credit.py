import shutil
import subprocess
from pathlib import Path

import pytest


def test_credit_pays_only_after_the_free_allowance_and_within_its_limits() -> None:
    node = shutil.which("node")
    if node is None:
        pytest.skip("Node.js is not installed")
    tests = Path(__file__).with_name("credit.test.mjs")
    result = subprocess.run([node, "--test", str(tests)], capture_output=True, text=True)
    assert result.returncode == 0, result.stdout + result.stderr
