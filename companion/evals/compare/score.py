"""Scores transcripts of the same recording against a short answer key.

    uv run python evals/compare/score.py KEY.txt HEMI.txt [OTTER.txt …]

Words and names are scored separately, so a tool that hears well but cannot say who spoke
shows as exactly that. The answer key covers a few minutes that a person typed out by ear,
one line per turn:

    Maya: what if the map showed where everyone is

A transcript may be the whole recording. The part that matches the key is found by itself.
Two transcript layouts are read: Hemi's download (`[9:41 PM] Maya: words`) and the common
export with the speaker and a time on one line and the words below it.

Keep the key and the transcripts out of this repository. They hold real people's words.
"""

import re
import sys
from dataclasses import dataclass
from pathlib import Path

LINE = re.compile(r"^(?:\[[^\]]*\]\s*)?([^:\[\]]{1,40}):\s+(\S.*)$")
HEADING = re.compile(r"^(.{1,40}?)\s+(?:\d+:)?\d{1,2}:\d\d$")
WORD = re.compile(r"[a-z0-9]+(?:'[a-z]+)?")


@dataclass(frozen=True)
class Word:
    text: str
    speaker: str


@dataclass(frozen=True)
class Score:
    words: int
    wrong_words: float
    named: float
    wrong_name: float

    def line(self, name: str) -> str:
        return (
            f"{name}: {self.wrong_words:.1%} of words wrong, {self.named:.1%} of speech "
            f"given to the right person, {self.wrong_name:.1%} to the wrong person "
            f"({self.words} words in the answer key)"
        )


def read(text: str) -> list[Word]:
    """The words of a transcript in order, each with who is said to have spoken it."""
    words: list[Word] = []
    speaker = ""
    for raw in text.splitlines():
        line = raw.strip()
        heading, turn = HEADING.match(line), LINE.match(line)
        if heading:
            speaker = heading[1].strip()
            continue
        if turn:
            speaker, line = turn[1].strip(), turn[2]
        if speaker:
            words += [Word(found, speaker.casefold()) for found in WORD.findall(line.lower())]
    return words


def align(key: list[Word], heard: list[Word]) -> tuple[list[Word | None], int]:
    """For each word of the key, the transcript word it lines up with (None if missed), and
    the number of word mistakes.

    Transcript words before and after the part the key covers cost nothing.
    """
    width = len(heard) + 1
    rows = [[0] * width]
    for i, wanted in enumerate(key, 1):
        above, row = rows[-1], [i] * width
        for j, got in enumerate(heard, 1):
            swap = above[j - 1] + (wanted.text != got.text)
            row[j] = min(swap, above[j] + 1, row[j - 1] + 1)
        rows.append(row)
    j = min(range(width), key=rows[-1].__getitem__)
    mistakes = rows[-1][j]
    matched: list[Word | None] = [None] * len(key)
    i = len(key)
    while i > 0:
        here = rows[i][j]
        if j > 0 and here == rows[i - 1][j - 1] + (key[i - 1].text != heard[j - 1].text):
            matched[i - 1] = heard[j - 1]
            i, j = i - 1, j - 1
        elif here == rows[i - 1][j] + 1:
            i -= 1
        else:
            j -= 1
    return matched, mistakes


def score(key_text: str, transcript: str) -> Score:
    key, heard = read(key_text), read(transcript)
    if not key:
        raise ValueError("the answer key has no lines like 'Maya: words'")
    matched, mistakes = align(key, heard)
    people = {word.speaker for word in key}
    right = sum(
        1 for want, got in zip(key, matched, strict=True) if got and got.speaker == want.speaker
    )
    wrong = sum(
        1
        for want, got in zip(key, matched, strict=True)
        if got and got.speaker != want.speaker and got.speaker in people
    )
    return Score(len(key), mistakes / len(key), right / len(key), wrong / len(key))


def main() -> None:
    if len(sys.argv) < 3:
        sys.exit(__doc__)
    key = Path(sys.argv[1]).read_text()
    for path in map(Path, sys.argv[2:]):
        print(score(key, path.read_text()).line(path.stem))


if __name__ == "__main__":
    main()
