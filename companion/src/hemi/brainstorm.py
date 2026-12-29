"""Follow a group's ideas, and decide when they have settled.

Claude reads the conversation and reports facts in a `Reading`. The code here checks them,
keeps the list of ideas, and decides from the facts and the clock when it is time to build.
"""

from collections.abc import Iterable, Mapping
from datetime import timedelta
from enum import StrEnum

from pydantic import Field

from hemi.models import Model

PAUSE = timedelta(seconds=6)
"""Long enough that people have probably finished the thought."""
LONG_PAUSE = timedelta(seconds=45)
"""Long enough to count as an ending even if nobody said so."""
LINES_WITHOUT_IDEAS = 4
"""Groups rarely go quiet. This much talk about other things counts as a pause."""


class BadAnswer(Exception):
    """Claude's answer broke a rule. The message says which, so that it can try again."""


class Standing(StrEnum):
    AGREED = "agreed"
    OPEN = "open"
    DROPPED = "dropped"


class IdeaReport(Model):
    """One idea that is new, or that changed since the list you were given."""

    idea_id: str | None = Field(description="Its id in the list, or null for a new idea.")
    text: str = Field(
        description="What the app should do, in one plain sentence. Leave out who said it."
    )
    standing: Standing = Field(
        description="agreed: someone else backed it, or the group carried on as if it was in. "
        "open: nobody took it up, or people still disagree. dropped: the group decided against it."
    )
    raised_in: tuple[int, ...] = Field(description="Lines where the idea was first put forward.")
    built_on_in: tuple[int, ...] = Field(
        description="Lines that added substance to it. A plain 'yeah' adds none."
    )
    changed_in: int = Field(
        description="The last line that changed what the idea is or whether the group wants it. "
        "Repeating or recapping it changes nothing."
    )
    changes_core: bool = Field(
        description="True only if it replaces what the app is mainly for, so that adding it to "
        "the present app would make no sense. An extra feature does not."
    )


class Reading(Model):
    """What Claude reports about the whole conversation so far. Facts only."""

    ideas: tuple[IdeaReport, ...] = Field(description="Only new ideas and ones that changed.")
    settled_in: int | None = Field(
        description="The last line where someone treated the plan as finished: summed it up as "
        "final, said that is everything, or said to go and make it. Null if nobody did."
    )
    moved_on_in: int | None = Field(
        description="The line where the group turned to another subject, if it has not come back "
        "to the app since. Null otherwise."
    )
    open_question_in: int | None = Field(
        description="The last line that asks what the app should do and still has no answer. "
        "Null if there is none."
    )


class Idea(Model):
    id: str
    text: str
    standing: Standing
    raised_in: tuple[int, ...]
    built_on_in: tuple[int, ...]
    changed_in: int
    changes_core: bool

    @property
    def sources(self) -> frozenset[int]:
        return frozenset((*self.raised_in, *self.built_on_in, self.changed_in))


def _latest(*lines: int | None) -> int | None:
    return max((line for line in lines if line is not None), default=None)


class Brainstorm:
    def __init__(self) -> None:
        self.ideas: dict[str, Idea] = {}
        self.read: frozenset[int] = frozenset()
        """The lines Claude has seen."""
        self._facts: Reading | None = None
        self._made = 0

    def check(self, reading: Reading, shown: Iterable[int]) -> None:
        """Raise `BadAnswer` if the reading points at an idea or a line that does not exist."""
        lines = frozenset(shown)
        cited = {reading.settled_in, reading.moved_on_in, reading.open_question_in} - {None}
        for idea in reading.ideas:
            if idea.idea_id is not None and idea.idea_id not in self.ideas:
                raise BadAnswer(f"There is no idea {idea.idea_id!r} in the list.")
            if not idea.raised_in:
                raise BadAnswer(f"No line in raised_in for: {idea.text}")
            cited |= {*idea.raised_in, *idea.built_on_in, idea.changed_in}
        if not cited <= lines:
            raise BadAnswer(f"These line numbers are not in the transcript: {cited - lines}")
        ids = [idea.idea_id for idea in reading.ideas if idea.idea_id is not None]
        if len(ids) != len(set(ids)):
            raise BadAnswer("The same idea_id appears twice.")

    def apply(self, reading: Reading, shown: Iterable[int]) -> None:
        shown = frozenset(shown)
        self.check(reading, shown)
        for report in reading.ideas:
            if report.idea_id is None:
                self._made += 1
            idea_id = report.idea_id or f"idea-{self._made}"
            before = self.ideas.get(idea_id)
            # Credit is only ever added to, so a later report cannot lose who raised an idea.
            raised = (*(before.raised_in if before else ()), *report.raised_in)
            built_on = (*(before.built_on_in if before else ()), *report.built_on_in)
            self.ideas[idea_id] = Idea(
                id=idea_id,
                text=report.text,
                standing=report.standing,
                raised_in=tuple(dict.fromkeys(raised)),
                built_on_in=tuple(n for n in dict.fromkeys(built_on) if n not in raised),
                changed_in=report.changed_in,
                changes_core=report.changes_core,
            )
        self.read = shown
        self._facts = reading

    def forget_lines(self, lines: Iterable[int]) -> None:
        """Drop every idea that rests on these lines, because their speaker did not agree."""
        gone = frozenset(lines)
        self.ideas = {key: idea for key, idea in self.ideas.items() if not idea.sources & gone}

    def agreed(self) -> dict[str, Idea]:
        return {k: i for k, i in self.ideas.items() if i.standing is Standing.AGREED}

    def concluded(self, quiet: timedelta, ended: bool) -> str | None:
        """Why the plan looks finished, or None while the group is still working on it."""
        if self._facts is None or not self.agreed():
            return None
        if ended:
            return "the conversation ended"
        question = self._facts.open_question_in
        sign = _latest(self._facts.settled_in, self._facts.moved_on_in)
        if (
            sign is not None
            and sign >= self._last_change()
            and (question is None or question < sign)
            and self._paused_since(sign, quiet)
        ):
            if sign == self._facts.moved_on_in:
                return "the group moved on to something else"
            return "someone said the plan was finished"
        if quiet >= LONG_PAUSE and question is None:
            return "nobody has added anything for a while"
        return None

    def paused(self, quiet: timedelta, ended: bool) -> bool:
        """Whether the latest additions are complete enough to act on together."""
        if self._facts is None:
            return False
        if ended:
            return True
        change = self._last_change()
        question = self._facts.open_question_in
        return (question is None or question < change) and self._paused_since(change, quiet)

    def _last_change(self) -> int:
        return max((idea.changed_in for idea in self.ideas.values()), default=-1)

    def _paused_since(self, line: int, quiet: timedelta) -> bool:
        return quiet >= PAUSE or sum(n > line for n in self.read) >= LINES_WITHOUT_IDEAS


class Changes(Model):
    """The difference between what was built and what the group now wants."""

    added: tuple[Idea, ...] = ()
    changed: tuple[Idea, ...] = ()
    removed: tuple[Idea, ...] = ()

    def __bool__(self) -> bool:
        return bool(self.added or self.changed or self.removed)

    @property
    def change_core(self) -> bool:
        return any(idea.changes_core for idea in (*self.added, *self.changed))


def changes(built: Mapping[str, Idea], now: Mapping[str, Idea]) -> Changes:
    """An idea leaves the app only when it was dropped or forgotten, not when it is debated."""
    return Changes(
        added=tuple(i for k, i in now.items() if k not in built and i.standing is Standing.AGREED),
        changed=tuple(
            i
            for k, i in now.items()
            if k in built and i.standing is Standing.AGREED and i.text != built[k].text
        ),
        removed=tuple(
            i for k, i in built.items() if k not in now or now[k].standing is Standing.DROPPED
        ),
    )
