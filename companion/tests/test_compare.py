"""The scorer that compares Hemi with another tool on one recording. All words are invented."""

import importlib.util
from pathlib import Path

import pytest

_PATH = Path(__file__).parents[1] / "evals" / "compare" / "score.py"
_SPEC = importlib.util.spec_from_file_location("compare_score", _PATH)
assert _SPEC and _SPEC.loader
compare = importlib.util.module_from_spec(_SPEC)
_SPEC.loader.exec_module(compare)

KEY = """Maya: what if the map showed where everyone is
Noor: yes and it should work without signal
"""


def test_a_perfect_transcript_scores_clean() -> None:
    result = compare.score(
        KEY,
        "Trip idea\nDec 30\n\n[9:41 PM] Maya: What if the map showed "
        "where everyone is?\n[9:41 PM] Noor: Yes, and it should work without signal.\n",
    )
    assert result.wrong_words == 0
    assert result.named == 1
    assert result.wrong_name == 0


def test_words_and_names_are_scored_apart() -> None:
    # Every word right, but the tool only numbers its speakers.
    other = (
        "Speaker 1  0:05\nwhat if the map showed where everyone is\n\n"
        "Speaker 2  0:09\nyes and it should work without signal\n"
    )
    result = compare.score(KEY, other)
    assert result.wrong_words == 0
    assert result.named == 0
    assert result.wrong_name == 0


def test_a_wrong_name_and_a_wrong_word_are_counted() -> None:
    result = compare.score(
        KEY,
        "Maya: what if the cap showed where everyone is\n"
        "Maya: yes and it should work without signal\n",
    )
    assert result.wrong_words == pytest.approx(1 / 15)
    assert result.wrong_name == pytest.approx(7 / 15)
    assert result.named == pytest.approx(8 / 15)


def test_the_key_can_cover_part_of_a_long_transcript() -> None:
    before, after = "filler talk before " * 30, "and more after " * 30
    long = f"Someone: {before}\n{KEY}Someone: {after}"
    assert compare.score(KEY, long).wrong_words == 0
