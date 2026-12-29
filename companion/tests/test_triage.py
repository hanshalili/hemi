import json
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import pytest

from hemi.models import Importance, Signals
from hemi.triage import triage

NOW = datetime(2027, 1, 4, 12, tzinfo=UTC)
CASES = Path(__file__).parents[1] / "evals" / "triage" / "cases.jsonl"


def load_cases() -> list[dict[str, Any]]:
    return [json.loads(line) for line in CASES.read_text().splitlines()]


@pytest.mark.parametrize("case", load_cases(), ids=lambda case: case["id"])
def test_labelled_signals_get_the_labelled_importance(case: dict[str, Any]) -> None:
    result = triage(Signals.model_validate(case["signals"]), NOW)
    assert result.importance is Importance[case["importance"]]
    assert result.reasons
