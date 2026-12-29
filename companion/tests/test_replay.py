from collections.abc import Mapping
from datetime import UTC, datetime

import pytest

from hemi.app import App, Edit, Patch
from hemi.brainstorm import Idea, IdeaReport, Reading, Standing
from hemi.prompts import Brief, Feature
from hemi.replay import TranscriptError, replay
from hemi.workshop import ClaudeError, Line, Offer

START = datetime(2027, 1, 4, 12, tzinfo=UTC)
TRANSCRIPT = """\
Maya: A list of places.
Sam: That's the plan.

Priya: Oh, and a packing list.
"""


class HearsListsAndPlans:
    """Every line with "list" in it is an agreed idea, and "the plan" settles things."""

    def __init__(self) -> None:
        self.down = False

    def read(self, lines: list[Line], ideas: Mapping[str, Idea], problem: str | None) -> Reading:
        if self.down:
            raise ClaudeError("Claude is down.")
        known = {n for idea in ideas.values() for n in idea.raised_in}
        new = tuple(
            IdeaReport(
                idea_id=None,
                text=line.text,
                standing=Standing.AGREED,
                raised_in=(line.number,),
                built_on_in=(),
                changed_in=line.number,
                changes_core=False,
            )
            for line in lines
            if "list" in line.text and line.number not in known
        )
        settled = [line.number for line in lines if "the plan" in line.text]
        return Reading(
            ideas=new,
            settled_in=max(settled, default=None),
            moved_on_in=None,
            open_question_in=None,
        )

    def brief(self, ideas: Mapping[str, Idea], problem: str | None) -> Brief:
        features = tuple(Feature(idea_ids=(k,), requirement=i.text) for k, i in ideas.items())
        return Brief(name="Trip", purpose="Plan.", features=features, assumptions=())

    def build(self, prompt: str, problem: str | None) -> App:
        return App(title="Trip", style="", body="<main></main>", script="")

    def patch(self, app: App, prompt: str, problem: str | None) -> Patch:
        return Patch(edits=(Edit(part="title", old=app.title, new=app.title + "!"),))


def test_a_typed_conversation_becomes_an_app_and_then_a_patch() -> None:
    asked: list[Offer] = []
    workshop = replay(TRANSCRIPT, HearsListsAndPlans(), lambda o: asked.append(o) or True, START)
    assert len(asked) == 1 and len(asked[0].ideas) == 1
    assert [v.app.title for v in workshop.versions] == ["Trip", "Trip!"]
    assert workshop.versions[-1].credits[1].raised_by == ("priya",)


def test_nothing_is_built_when_the_owner_says_no() -> None:
    workshop = replay(TRANSCRIPT, HearsListsAndPlans(), lambda offer: False, START)
    assert workshop.versions == []


def test_a_failure_is_reported_and_the_conversation_carries_on() -> None:
    mind = HearsListsAndPlans()
    mind.down = True
    said: list[str] = []
    workshop = replay(TRANSCRIPT, mind, lambda offer: True, START, report=said.append)
    assert workshop.versions == [] and "Claude is down. Hemi will try again." in said


@pytest.mark.parametrize("line", ["no colon here", ": nobody said this", "Maya:"])
def test_a_line_that_is_not_someone_speaking_is_refused_before_anything_is_sent(line: str) -> None:
    with pytest.raises(TranscriptError, match="Line 2"):
        replay(f"Maya: A list.\n{line}\n", HearsListsAndPlans(), lambda offer: True, START)
