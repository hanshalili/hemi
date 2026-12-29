"""Run a group session: follow the ideas, offer a build, then patch in what people add.

The owner's yes to a recap is what starts a build. It also covers small patches later in the
same session, because only the owner sees them and each can be undone. A change to what the app
is for needs a new yes. Sharing the app is a different tool and is not built.

Only words from people Hemi recognised, and who agreed, are read at all. If one of them
withdraws, their ideas go, and so does every version that was built with them.
"""

from collections.abc import Callable, Mapping
from datetime import datetime, timedelta
from enum import StrEnum
from typing import Protocol

from hemi.actions import Effect, Origin, Tool, Verdict, authorize
from hemi.app import App, Patch
from hemi.brainstorm import BadAnswer, Brainstorm, Changes, Idea, Reading, changes
from hemi.consent import ConsentLedger, Scope
from hemi.models import Model, Utterance
from hemi.prompts import Brief, patch_prompt

BUILD_APP = Tool(name="build_app", effect=Effect.PRIVATE)

READ_AFTER_LINES = 8
READ_AFTER_QUIET = timedelta(seconds=3)
REST_AFTER_FAILURE = timedelta(seconds=30)


class ClaudeError(Exception):
    """Claude could not be reached, or its answer could not be used."""


class NotSignedIn(ClaudeError):
    """Hemi has no key for Claude, or Claude turned it down. Trying again will not help."""


class Line(Model):
    number: int
    speaker: str
    """A letter, so the words go out without saying whose voice was matched."""
    text: str


class Mind(Protocol):
    """The parts of a session that need Claude.

    `problem` says what was wrong with the last answer, when Hemi asks again.
    """

    def read(
        self, lines: list[Line], ideas: Mapping[str, Idea], problem: str | None
    ) -> Reading: ...

    def brief(self, ideas: Mapping[str, Idea], problem: str | None) -> Brief: ...

    def build(self, prompt: str, problem: str | None) -> App: ...

    def patch(self, app: App, prompt: str, problem: str | None) -> Patch: ...


class OfferKind(StrEnum):
    BUILD = "build"
    REWORK = "rework"
    """The group changed what the app is for, so patching it would not make sense."""


class Offer(Model):
    """What Hemi would build and why it thinks now is the time. It waits for the owner's yes."""

    kind: OfferKind
    because: str
    ideas: dict[str, Idea]


class Credit(Model):
    """Who an idea came from."""

    idea: Idea
    raised_by: tuple[str, ...]
    built_on_by: tuple[str, ...]


class Version(Model):
    number: int
    app: App
    prompt: str
    """What Hemi asked for, word for word."""
    ideas: dict[str, Idea]
    credits: tuple[Credit, ...]


type Change = tuple[str, str, str]


def _changes(difference: Changes) -> set[Change]:
    """Identify each change, so that one the owner turned down is not made again."""
    kinds = (
        ("added", difference.added),
        ("changed", difference.changed),
        ("removed", difference.removed),
    )
    return {(kind, idea.id, idea.text) for kind, ideas in kinds for idea in ideas}


def _ask[T](call: Callable[[str | None], T], check: Callable[[T], object]) -> T:
    """Ask Claude, and once more with the reason if the answer breaks a rule."""
    problem = None
    for _ in range(2):
        try:
            answer = call(problem)
            check(answer)
        except BadAnswer as error:
            problem = str(error)
        else:
            return answer
    # The reason can quote what people said, so it goes back to Claude and nowhere else.
    raise ClaudeError("Claude gave two answers in a row that could not be used.")


class Workshop:
    def __init__(self, ledger: ConsentLedger, mind: Mind) -> None:
        self.versions: list[Version] = []
        """What the app has been, oldest first. The last one is current."""
        self.pending: Offer | None = None
        """The offer waiting for the owner's answer."""
        self._ledger = ledger
        self._mind = mind
        self._brainstorm = Brainstorm()
        self._lines: list[Utterance] = []
        self._made = 0
        self._declined: set[Change] = set()
        self._offered: set[Change] = set()
        """What the last offer would change. The same offer is made only once."""
        self._rest_until: datetime | None = None

    @property
    def ideas(self) -> Mapping[str, Idea]:
        """Every idea heard so far, whatever its standing."""
        return self._brainstorm.ideas

    def hear(self, utterance: Utterance) -> None:
        self._lines.append(utterance)

    def name_voices(self, people: Mapping[str, str | None]) -> None:
        """Take the speaker tracker's current answer for each label, which may correct old ones."""
        self._lines = [
            u.model_copy(update={"person_id": people.get(u.diarization_label, u.person_id)})
            for u in self._lines
        ]

    def tick(self, now: datetime, ended: bool = False) -> Offer | Version | None:
        """Do whatever is due. Call it about once a second, and once more when people leave.

        Raises `ClaudeError` if Claude fails. Nothing is lost, and Hemi tries again later.
        """
        self._forget_withdrawn(now)
        if self._rest_until and now < self._rest_until and not ended:
            return None
        try:
            return self._tick(now, ended)
        except ClaudeError:
            self._rest_until = now + REST_AFTER_FAILURE
            raise

    def propose(self, origin: Origin, now: datetime) -> Offer | None:
        """The owner asks for a build now, without waiting for the group to wind down."""
        if authorize(BUILD_APP, origin) is not Verdict.RUN or origin is not Origin.OWNER_REQUEST:
            return None
        self._forget_withdrawn(now)
        shown = self._shown(now)
        if set(shown) - self._brainstorm.read:
            self._read(shown)
        wanted = self._apply(self._open_changes())
        if not wanted or not changes(self._built(), wanted):
            return None
        kind = OfferKind.REWORK if self.versions else OfferKind.BUILD
        self._offered = set()
        return self._offer(kind, "you asked for it", wanted)

    def answer(self, offer: Offer, yes: bool, origin: Origin, now: datetime) -> Version | None:
        """Build if the owner said yes. Anyone else's yes, and anyone else's no, does nothing.

        The yes covers the offer the owner was shown, so only the latest offer can be answered.
        """
        if authorize(BUILD_APP, origin) is not Verdict.RUN or origin is not Origin.OWNER_REQUEST:
            return None
        if offer != self.pending:
            raise ValueError("that offer is no longer the one waiting for an answer")
        self.pending = None
        self._forget_withdrawn(now)
        if not yes:
            self._declined |= _changes(self._turned_down(offer))
            return None
        # Less anything withdrawn since. What people added after the offer follows as a patch.
        ideas = {k: i for k, i in offer.ideas.items() if k in self._brainstorm.ideas}
        if not ideas:
            return None
        try:
            brief = _ask(lambda p: self._mind.brief(ideas, p), lambda b: b.check(ideas))
            prompt = brief.prompt()
            app = _ask(lambda p: self._mind.build(prompt, p), App.check)
        except ClaudeError:
            self._offered = set()
            raise
        return self._keep(app, prompt, ideas)

    def undo(self) -> Version:
        """Go back one version, and leave out what the undone one changed."""
        if len(self.versions) < 2:
            raise ValueError("there is no earlier version")
        undone = self.versions.pop()
        self._declined |= _changes(changes(self.versions[-1].ideas, undone.ideas))
        return self.versions[-1]

    def _tick(self, now: datetime, ended: bool) -> Offer | Version | None:
        shown = self._shown(now)
        if not shown:
            return None
        quiet = now - self._lines[shown[-1]].ended_at
        unread = len(set(shown) - self._brainstorm.read)
        if unread and (ended or unread >= READ_AFTER_LINES or quiet >= READ_AFTER_QUIET):
            self._read(shown)
        elif unread:
            return None

        difference = self._open_changes()
        if not difference:
            return None
        if not self.versions:
            because = self._brainstorm.concluded(quiet, ended)
            if because is None:
                return None
            return self._offer(OfferKind.BUILD, because, self._brainstorm.agreed())
        if not self._brainstorm.paused(quiet, ended):
            return None
        wanted = self._apply(difference)
        if difference.change_core:
            because = "the group changed what the app is for"
            return self._offer(OfferKind.REWORK, because, wanted)
        return self._patch(difference, wanted)

    def _shown(self, now: datetime) -> list[int]:
        return [n for n in range(len(self._lines)) if self._may_use(n, now)]

    def _read(self, shown: list[int]) -> None:
        letters: dict[str | None, str] = {}
        lines: list[Line] = []
        for n in shown:
            person = self._lines[n].person_id
            letter = letters.setdefault(person, f"Person {len(letters) + 1}")
            lines.append(Line(number=n, speaker=letter, text=self._lines[n].text))
        ideas = self._brainstorm.ideas
        reading = _ask(
            lambda p: self._mind.read(lines, ideas, p), lambda r: self._brainstorm.check(r, shown)
        )
        self._brainstorm.apply(reading, shown)

    def _patch(self, difference: Changes, wanted: dict[str, Idea]) -> Version:
        app, prompt = self.versions[-1].app, patch_prompt(difference)
        patch = _ask(lambda p: self._mind.patch(app, prompt, p), lambda patch: patch.apply(app))
        return self._keep(patch.apply(app), prompt, wanted)

    def _keep(self, app: App, prompt: str, ideas: dict[str, Idea]) -> Version:
        self._made += 1
        credits = tuple(
            Credit(
                idea=idea,
                raised_by=self._people(idea.raised_in),
                built_on_by=self._people(idea.built_on_in),
            )
            for idea in ideas.values()
        )
        version = Version(number=self._made, app=app, prompt=prompt, ideas=ideas, credits=credits)
        self.versions.append(version)
        return version

    def _people(self, lines: tuple[int, ...]) -> tuple[str, ...]:
        people = (self._lines[n].person_id for n in lines)
        return tuple(dict.fromkeys(person for person in people if person is not None))

    def _built(self) -> dict[str, Idea]:
        return self.versions[-1].ideas if self.versions else {}

    def _offer(self, kind: OfferKind, because: str, ideas: dict[str, Idea]) -> Offer | None:
        offered = _changes(changes(self._built(), ideas))
        if offered == self._offered:
            return None
        self._offered = offered
        self.pending = Offer(kind=kind, because=because, ideas=ideas)
        return self.pending

    def _turned_down(self, offer: Offer) -> Changes:
        """A no to a rework keeps the app as it is, but still lets the small additions in."""
        difference = changes(self._built(), offer.ideas)
        if offer.kind is OfferKind.BUILD:
            return difference
        return Changes(
            added=tuple(i for i in difference.added if i.changes_core),
            changed=tuple(i for i in difference.changed if i.changes_core),
            removed=difference.removed,
        )

    def _open_changes(self) -> Changes:
        """What the group wants changed, less what the owner turned down or undid."""
        difference = changes(self._built(), self._brainstorm.ideas)

        def keep(kind: str, ideas: tuple[Idea, ...]) -> tuple[Idea, ...]:
            return tuple(i for i in ideas if (kind, i.id, i.text) not in self._declined)

        return Changes(
            added=keep("added", difference.added),
            changed=keep("changed", difference.changed),
            removed=keep("removed", difference.removed),
        )

    def _apply(self, difference: Changes) -> dict[str, Idea]:
        gone = {idea.id for idea in difference.removed}
        kept = {k: i for k, i in self._built().items() if k not in gone}
        return kept | {idea.id: idea for idea in (*difference.added, *difference.changed)}

    def _may_use(self, number: int, now: datetime) -> bool:
        """Whether the speaker is known, and agreed both to storage and to sending to Claude."""
        u = self._lines[number]
        return (
            u.person_id is not None
            and bool(self._ledger.storable([u], now))
            and self._ledger.allows(u.person_id, Scope.BUILD, u.started_at)
            and self._ledger.allows(u.person_id, Scope.BUILD, now)
        )

    def _forget_withdrawn(self, now: datetime) -> None:
        """Drop the ideas of anyone who no longer agrees, and every version built with them."""
        gone = {n for n in range(len(self._lines)) if not self._may_use(n, now)}
        self._brainstorm.forget_lines(gone)
        clean = [v for v in self.versions if not any(i.sources & gone for i in v.ideas.values())]
        if len(clean) < len(self.versions):
            self.versions = clean
            self._offered = set()
