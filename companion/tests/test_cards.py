import json
import shutil
import subprocess
from pathlib import Path

import pytest

from hemi.actions import Effect, Origin, Tool, authorize

SITE = Path(__file__).parent.parent / "src" / "hemi" / "site"


def node() -> str:
    found = shutil.which("node")
    if found is None:
        pytest.skip("Node.js is not installed")
    return found


def test_what_hemi_prepares_opens_the_persons_own_apps() -> None:
    tests = Path(__file__).with_name("cards.test.mjs")
    result = subprocess.run([node(), "--test", str(tests)], capture_output=True, text=True)
    assert result.returncode == 0, result.stdout + result.stderr


@pytest.mark.parametrize("origin", list(Origin))
@pytest.mark.parametrize(
    ("tool", "effect"),
    [
        ("remember", Effect.PRIVATE),
        ("forget", Effect.PRIVATE),
        ("lookBack", Effect.PRIVATE),
        ("prepare", Effect.PRIVATE),
        ("handOver", Effect.OUTWARD),
        ("searchWeb", Effect.OUTWARD),
    ],
)
def test_the_page_decides_as_the_program_does(tool: str, effect: Effect, origin: Origin) -> None:
    script = (
        f"import {{ authorize }} from {json.dumps((SITE / 'tools.js').as_uri())};"
        f"console.log(authorize({json.dumps(tool)}, {json.dumps(origin.value)}))"
    )
    result = subprocess.run(
        [node(), "--input-type=module", "-e", script], capture_output=True, text=True
    )
    assert result.stdout.strip() == authorize(Tool(name=tool, effect=effect), origin).value
