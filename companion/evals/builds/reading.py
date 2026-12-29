"""Score how well Hemi follows invented group conversations, using the real reading model.

    uv run python evals/builds/reading.py

This calls Claude, so it needs a key and costs a few cents. Only the reading is real: the plan
and the app are stand-ins, because this measures whether Hemi heard the right ideas at the
right time, credited the right people and offered to build at the right moment.
"""

import json
import sys
from collections.abc import Mapping
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from hemi.app import App, Edit, Patch
from hemi.brainstorm import Idea, Reading, Standing
from hemi.claude import Claude
from hemi.prompts import Brief, Feature
from hemi.replay import replay
from hemi.workshop import Line, Mind, Offer, OfferKind

HERE = Path(__file__).parent / "conversations"
START = datetime(2027, 1, 4, 12, tzinfo=UTC)


class RealReading:
    """Claude reads. The plan and the app are stand-ins."""

    def __init__(self, reader: Mind) -> None:
        self.reader = reader
        self.heard = 0
        """How many lines the last reading covered."""

    def read(self, lines: list[Line], ideas: Mapping[str, Idea], problem: str | None) -> Reading:
        self.heard = len(lines)
        return self.reader.read(lines, ideas, problem)

    def brief(self, ideas: Mapping[str, Idea], problem: str | None) -> Brief:
        features = tuple(Feature(idea_ids=(k,), requirement=i.text) for k, i in ideas.items())
        return Brief(name="App", purpose="Stand-in.", features=features, assumptions=())

    def build(self, prompt: str, problem: str | None) -> App:
        return App(title="1", style="", body="<main></main>", script="")

    def patch(self, app: App, prompt: str, problem: str | None) -> Patch:
        return Patch(edits=(Edit(part="title", old=app.title, new=app.title + "1"),))


class Score:
    def __init__(self) -> None:
        self.right = 0
        self.of = 0
        self.notes: list[str] = []

    def check(self, passed: bool, note: str) -> None:
        self.of += 1
        self.right += passed
        if not passed:
            self.notes.append(note)


def about(idea: Idea, words: list[str]) -> bool:
    return any(word in idea.text.lower() for word in words)


def score(text: str, labels: dict[str, Any], mind: RealReading) -> Score:
    result = Score()
    spoken = [line for line in text.splitlines() if line.strip()]
    settles = next(n for n, line in enumerate(spoken) if labels["settles_at"] in line)
    offers: list[tuple[Offer, int]] = []

    def approve(offer: Offer) -> bool:
        offers.append((offer, mind.heard))
        return True

    workshop = replay(text, mind, approve, START, report=result.notes.append)
    final = workshop.versions[-1].ideas if workshop.versions else {}
    people = {c.idea.id: c for v in workshop.versions[-1:] for c in v.credits}

    for wanted in labels["ideas"]:
        name = wanted["about"][0]
        found = [idea for idea in final.values() if about(idea, wanted["about"])]
        result.check(bool(found), f"missed the idea about {name}")
        if not found:
            continue
        credit = people[found[0].id]
        result.check(
            wanted["raised_by"] in credit.raised_by,
            f"{name}: raised by {wanted['raised_by']}, but Hemi said {credit.raised_by}",
        )
        for person in wanted.get("built_on_by", []):
            result.check(
                person in (*credit.raised_by, *credit.built_on_by),
                f"{name}: {person} built on it and got no credit",
            )
    for words in labels["not_ideas"]:
        wrong = [idea.text for idea in final.values() if about(idea, words)]
        result.check(not wrong, f"built something the group did not want: {wrong}")
    agreed_and_open = [i for i in workshop.ideas.values() if i.standing is not Standing.DROPPED]
    result.check(
        len(agreed_and_open) <= len(labels["ideas"]) + labels["first_version_has"],
        f"too many ideas: {[i.text for i in agreed_and_open]}",
    )

    result.check(bool(offers), "never offered to build")
    if offers:
        first, heard = offers[0]
        result.check(heard > settles, f"offered to build early, after line {heard}")
        result.check(
            len(first.ideas) == labels["first_version_has"],
            f"first version had {len(first.ideas)} ideas, not {labels['first_version_has']}: "
            f"{[i.text for i in first.ideas.values()]}",
        )
    reworked = any(offer.kind is OfferKind.REWORK for offer, _ in offers)
    result.check(reworked == labels["rework"], f"asked to start again: {reworked}")
    result.check(len(workshop.versions) >= 2, "later ideas never reached the app")
    return result


def main() -> int:
    mind = RealReading(Claude())
    right = of = 0
    for path in sorted(HERE.glob("*.txt")):
        labels = json.loads(path.with_suffix(".json").read_text())
        result = score(path.read_text(), labels, mind)
        right, of = right + result.right, of + result.of
        print(f"{path.stem}: {result.right} of {result.of}")
        for note in result.notes:
            print(f"  - {note}")
    print(f"\nTotal: {right} of {of}")
    return 0 if right == of else 1


if __name__ == "__main__":
    sys.exit(main())
