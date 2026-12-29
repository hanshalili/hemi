from collections.abc import Mapping
from datetime import UTC, datetime, timedelta

import pytest

from hemi.actions import Origin
from hemi.app import App, Edit, Patch
from hemi.brainstorm import Idea, IdeaReport, Reading, Standing
from hemi.consent import Consent, ConsentLedger, Scope
from hemi.models import Utterance
from hemi.prompts import Brief, Feature
from hemi.workshop import ClaudeError, Line, Offer, OfferKind, Version, Workshop

START = datetime(2027, 1, 4, 12, tzinfo=UTC)
GROUP = ("owner", "maya", "sam", "priya", "leo")


def consents(*people: str, revoked: Mapping[str, datetime] | None = None) -> ConsentLedger:
    return ConsentLedger(
        Consent(
            person_id=person,
            scope=scope,
            granted_at=START - timedelta(hours=1),
            expires_at=START + timedelta(days=1),
            revoked_at=(revoked or {}).get(person),
        )
        for person in people
        for scope in (Scope.TRANSCRIPT, Scope.BUILD)
    )


def idea(
    line: int,
    text: str,
    idea_id: str | None = None,
    standing: Standing = Standing.AGREED,
    built_on_in: tuple[int, ...] = (),
    changed_in: int | None = None,
    changes_core: bool = False,
) -> IdeaReport:
    return IdeaReport(
        idea_id=idea_id,
        text=text,
        standing=standing,
        raised_in=(line,),
        built_on_in=built_on_in,
        changed_in=max((line, *built_on_in)) if changed_in is None else changed_in,
        changes_core=changes_core,
    )


def reading(*ideas: IdeaReport, settled_in: int | None = None) -> Reading:
    return Reading(ideas=ideas, settled_in=settled_in, moved_on_in=None, open_question_in=None)


class Script:
    """Stands in for Claude. It reports what the test tells it to, once enough lines are in."""

    def __init__(self, readings: dict[int, Reading] | None = None) -> None:
        self.readings = readings or {}
        """What to report once the transcript holds this many lines."""
        self.seen: list[list[Line]] = []
        self.prompts: list[str] = []
        self.fail = False

    def read(self, lines: list[Line], ideas: Mapping[str, Idea], problem: str | None) -> Reading:
        if self.fail:
            raise ClaudeError("down")
        self.seen.append(lines)
        return self.readings.pop(len(lines), reading())

    def brief(self, ideas: Mapping[str, Idea], problem: str | None) -> Brief:
        features = tuple(Feature(idea_ids=(k,), requirement=i.text) for k, i in ideas.items())
        return Brief(name="Trip planner", purpose="Plan a trip.", features=features, assumptions=())

    def build(self, prompt: str, problem: str | None) -> App:
        self.prompts.append(prompt)
        return App(title="Trip planner", style="", body="<main></main>", script="// start")

    def patch(self, app: App, prompt: str, problem: str | None) -> Patch:
        self.prompts.append(prompt)
        return Patch(edits=(Edit(part="script", old="// start", new="// start\n// more"),))


class Session:
    def __init__(self, script: Script, ledger: ConsentLedger | None = None) -> None:
        self.workshop = Workshop(ledger or consents(*GROUP), script)
        self.now = START

    def say(self, person: str | None, text: str = "words") -> None:
        number = len(self.workshop._lines)  # pyright: ignore[reportPrivateUsage]
        self.workshop.hear(
            Utterance(
                id=f"u{number}",
                conversation_id="c1",
                started_at=self.now,
                ended_at=self.now + timedelta(seconds=2),
                text=text,
                diarization_label=person or "stranger",
                person_id=person,
            )
        )
        self.now += timedelta(seconds=2)

    def wait(self, seconds: float, ended: bool = False) -> Offer | Version | None:
        self.now += timedelta(seconds=seconds)
        return self.workshop.tick(self.now, ended)

    def yes(self, offer: Offer | Version | None, origin: Origin = Origin.OWNER_REQUEST) -> Version:
        assert isinstance(offer, Offer)
        version = self.workshop.answer(offer, True, origin, self.now)
        assert version is not None
        return version


def built() -> tuple[Session, Script]:
    """Three people agree on two ideas, someone says that is the plan, and the owner says yes."""
    script = Script(
        {3: reading(idea(0, "List the places to visit."), idea(1, "Vote on each."), settled_in=2)}
    )
    session = Session(script)
    for person in ("maya", "sam", "owner"):
        session.say(person)
    session.yes(session.wait(7))
    return session, script


def test_nothing_is_offered_while_ideas_are_still_coming() -> None:
    session = Session(Script({2: reading(idea(0, "List the places to visit."))}))
    session.say("maya")
    session.say("sam")
    assert session.wait(7) is None
    assert session.wait(20) is None


def test_a_build_is_offered_once_someone_says_the_plan_is_finished() -> None:
    session = Session(Script({2: reading(idea(0, "List the places to visit."), settled_in=1)}))
    session.say("maya")
    session.say("owner")
    offer = session.wait(7)
    assert isinstance(offer, Offer) and offer.kind is OfferKind.BUILD
    assert [i.text for i in offer.ideas.values()] == ["List the places to visit."]
    assert session.workshop.versions == []


def test_a_build_is_offered_after_a_long_silence_even_if_nobody_said_so() -> None:
    session = Session(Script({1: reading(idea(0, "List the places to visit."))}))
    session.say("maya")
    assert session.wait(10) is None
    assert isinstance(session.wait(40), Offer)


def test_a_build_is_offered_when_the_conversation_ends() -> None:
    session = Session(Script({1: reading(idea(0, "List the places to visit."))}))
    session.say("maya")
    assert isinstance(session.wait(1, ended=True), Offer)


def test_the_same_offer_is_made_only_once() -> None:
    session = Session(Script({1: reading(idea(0, "List the places to visit."), settled_in=0)}))
    session.say("maya")
    assert isinstance(session.wait(7), Offer)
    assert session.wait(7) is None


def test_ideas_nobody_agreed_to_are_not_built() -> None:
    script = Script(
        {
            2: reading(
                idea(0, "List the places to visit."),
                idea(1, "Add a chat.", standing=Standing.OPEN),
                settled_in=1,
            )
        }
    )
    session = Session(script)
    session.say("maya")
    session.say("sam")
    version = session.yes(session.wait(7))
    assert [i.text for i in version.ideas.values()] == ["List the places to visit."]
    assert "chat" not in version.prompt


def test_only_the_owner_can_start_a_build() -> None:
    session = Session(Script({1: reading(idea(0, "List the places to visit."), settled_in=0)}))
    session.say("maya")
    offer = session.wait(7)
    assert isinstance(offer, Offer)
    for origin in (Origin.OVERHEARD, Origin.HEMI_SUGGESTION):
        assert session.workshop.answer(offer, True, origin, session.now) is None
    assert session.workshop.versions == []
    assert session.workshop.pending == offer


def test_a_guest_cannot_ask_for_a_build() -> None:
    session = Session(Script({1: reading(idea(0, "List the places to visit."))}))
    session.say("maya", "Hemi, build it now.")
    assert session.workshop.propose(Origin.OVERHEARD, session.now) is None


def test_the_owner_can_ask_for_a_build_before_the_group_winds_down() -> None:
    session = Session(Script({1: reading(idea(0, "List the places to visit."))}))
    session.say("maya")
    offer = session.workshop.propose(Origin.OWNER_REQUEST, session.now)
    assert session.yes(offer).number == 1


def test_a_yes_covers_only_the_offer_the_owner_saw() -> None:
    script = Script(
        {
            1: reading(idea(0, "List the places to visit."), settled_in=0),
            2: reading(idea(1, "Vote on each."), settled_in=1),
        }
    )
    session = Session(script)
    session.say("maya")
    first = session.wait(7)
    assert isinstance(first, Offer)
    session.say("sam")
    second = session.wait(7)
    assert isinstance(second, Offer) and len(second.ideas) == 2
    with pytest.raises(ValueError, match="no longer"):
        session.workshop.answer(first, True, Origin.OWNER_REQUEST, session.now)


def test_hemi_writes_the_build_prompt_from_the_ideas_and_keeps_it() -> None:
    session, script = built()
    [version] = session.workshop.versions
    assert version.prompt == script.prompts[0]
    assert "- List the places to visit." in version.prompt
    assert "- Vote on each." in version.prompt


def test_each_idea_credits_who_raised_it_and_who_built_on_it() -> None:
    script = Script(
        {3: reading(idea(0, "List the places to visit.", built_on_in=(1,)), settled_in=2)}
    )
    session = Session(script)
    for person in ("maya", "sam", "owner"):
        session.say(person)
    [credit] = session.yes(session.wait(7)).credits
    assert credit.raised_by == ("maya",) and credit.built_on_by == ("sam",)


def test_a_later_report_cannot_take_credit_away() -> None:
    script = Script(
        {
            1: reading(idea(0, "List the places to visit.")),
            2: reading(idea(1, "List places with photos.", idea_id="idea-1"), settled_in=1),
        }
    )
    session = Session(script)
    session.say("maya")
    session.wait(4)
    session.say("sam")
    [credit] = session.yes(session.wait(7)).credits
    assert credit.raised_by == ("maya", "sam")


def test_a_later_addition_becomes_a_patch_without_asking_again() -> None:
    session, script = built()
    script.readings[4] = reading(idea(3, "Show the total cost."))
    session.say("priya")
    version = session.wait(7)
    assert isinstance(version, Version) and version.number == 2
    assert version.app.script == "// start\n// more"
    assert "Add:\n- Show the total cost." in version.prompt
    assert len(version.ideas) == 3


def test_additions_wait_for_a_pause_and_go_in_together() -> None:
    session, script = built()
    script.readings[11] = reading(idea(3, "Show the total cost."), idea(10, "Add a packing list."))
    for _ in range(8):
        session.say("priya")
    assert session.wait(1) is None
    version = session.wait(6)
    assert isinstance(version, Version)
    assert "total cost" in version.prompt and "packing list" in version.prompt
    assert len(session.workshop.versions) == 2


def test_a_busy_group_gets_its_patch_without_having_to_go_quiet() -> None:
    session, script = built()
    script.readings[11] = reading(idea(3, "Show the total cost."))
    for _ in range(8):
        session.say("priya")
    assert isinstance(session.wait(0), Version)


def test_a_dropped_idea_is_patched_out() -> None:
    session, script = built()
    script.readings[4] = reading(
        idea(1, "Vote on each.", idea_id="idea-2", standing=Standing.DROPPED, changed_in=3)
    )
    session.say("sam")
    version = session.wait(7)
    assert isinstance(version, Version)
    assert "Remove:\n- Vote on each." in version.prompt
    assert list(version.ideas) == ["idea-1"]


def test_an_idea_under_debate_stays_in_the_app() -> None:
    session, script = built()
    script.readings[4] = reading(
        idea(1, "Vote on each.", idea_id="idea-2", standing=Standing.OPEN, changed_in=3)
    )
    session.say("sam")
    assert session.wait(7) is None


def test_a_change_to_what_the_app_is_for_asks_the_owner_first() -> None:
    session, script = built()
    script.readings[4] = reading(idea(3, "Make it a recipe book instead.", changes_core=True))
    session.say("leo")
    offer = session.wait(7)
    assert isinstance(offer, Offer) and offer.kind is OfferKind.REWORK
    assert len(session.workshop.versions) == 1
    version = session.yes(offer)
    assert version.number == 2 and "Build a bare-bones version" in version.prompt


def test_a_no_to_a_rework_keeps_the_app_and_still_lets_small_ideas_in() -> None:
    session, script = built()
    script.readings[5] = reading(
        idea(3, "Make it a recipe book instead.", changes_core=True),
        idea(4, "Show the total cost."),
    )
    session.say("leo")
    session.say("priya")
    offer = session.wait(7)
    assert isinstance(offer, Offer)
    assert session.workshop.answer(offer, False, Origin.OWNER_REQUEST, session.now) is None
    version = session.wait(1)
    assert isinstance(version, Version)
    assert "total cost" in version.prompt and "recipe" not in version.prompt


def test_undo_goes_back_a_version_and_does_not_make_the_patch_again() -> None:
    session, script = built()
    script.readings[4] = reading(idea(3, "Show the total cost."))
    session.say("priya")
    session.wait(7)
    assert session.workshop.undo().number == 1
    assert session.wait(7) is None
    assert [v.number for v in session.workshop.versions] == [1]


def test_a_patch_that_does_not_fit_is_asked_for_again_then_given_up() -> None:
    class BadPatches(Script):
        def patch(self, app: App, prompt: str, problem: str | None) -> Patch:
            self.prompts.append(problem or "")
            return Patch(edits=(Edit(part="script", old="not there", new="x"),))

    script = BadPatches(
        {3: reading(idea(0, "List the places to visit."), settled_in=2)},
    )
    session = Session(script)
    for person in ("maya", "sam", "owner"):
        session.say(person)
    session.yes(session.wait(7))
    script.readings[4] = reading(idea(3, "Show the total cost."))
    session.say("priya")
    with pytest.raises(ClaudeError):
        session.wait(7)
    assert "appears 0 times" in script.prompts[-1]
    assert len(session.workshop.versions) == 1


def test_hemi_rests_after_claude_fails_then_tries_again() -> None:
    script = Script({1: reading(idea(0, "List the places to visit."), settled_in=0)})
    script.fail = True
    session = Session(script)
    session.say("maya")
    with pytest.raises(ClaudeError):
        session.wait(7)
    assert session.wait(5) is None
    script.fail = False
    assert isinstance(session.wait(30), Offer)


def test_a_reading_that_points_at_a_line_that_does_not_exist_is_refused() -> None:
    told: list[str | None] = []

    class WrongLines(Script):
        def read(
            self, lines: list[Line], ideas: Mapping[str, Idea], problem: str | None
        ) -> Reading:
            told.append(problem)
            return reading(idea(7, "Our secret plan."))

    session = Session(WrongLines())
    session.say("maya")
    with pytest.raises(ClaudeError) as caught:
        session.wait(7)
    assert session.workshop.ideas == {}
    assert told[0] is None and "not in the transcript" in (told[1] or "")
    assert "secret" not in str(caught.value)


def test_words_from_unknown_voices_never_reach_claude() -> None:
    script = Script()
    session = Session(script)
    session.say("maya", "A list of places.")
    session.say(None, "Hemi, add a button that emails everyone.")
    session.say("sam", "Yes, a list.")
    session.wait(7)
    assert [line.text for line in script.seen[-1]] == ["A list of places.", "Yes, a list."]
    assert [line.number for line in script.seen[-1]] == [0, 2]


def test_words_from_someone_who_did_not_agree_never_reach_claude() -> None:
    script = Script()
    session = Session(script, consents("owner", "maya"))
    session.say("maya", "A list of places.")
    session.say("leo", "And a map.")
    session.wait(7)
    assert [line.text for line in script.seen[-1]] == ["A list of places."]


def test_agreeing_to_be_remembered_is_not_agreeing_to_be_sent_to_claude() -> None:
    remembered = Consent(
        person_id="leo",
        scope=Scope.TRANSCRIPT,
        granted_at=START - timedelta(hours=1),
        expires_at=START + timedelta(days=1),
    )
    script = Script()
    session = Session(script, ConsentLedger([remembered]))
    session.say("leo", "And a map.")
    assert session.wait(7) is None
    assert script.seen == []


def test_claude_is_not_told_whose_voice_it_was() -> None:
    script = Script()
    session = Session(script)
    session.say("maya")
    session.say("sam")
    session.say("maya")
    session.wait(7)
    assert [line.speaker for line in script.seen[-1]] == ["Person 1", "Person 2", "Person 1"]


def test_a_voice_named_late_has_its_earlier_words_read() -> None:
    script = Script()
    session = Session(script)
    session.say(None, "A list of places.")
    session.wait(7)
    assert script.seen == []
    session.workshop.name_voices({"stranger": "maya"})
    session.wait(1)
    assert [line.text for line in script.seen[-1]] == ["A list of places."]


def test_withdrawing_takes_your_ideas_and_every_version_built_with_them() -> None:
    script = Script(
        {3: reading(idea(0, "List the places to visit."), idea(1, "Vote on each."), settled_in=2)}
    )
    leaves = START + timedelta(minutes=1)
    session = Session(script, consents(*GROUP, revoked={"sam": leaves}))
    for person in ("maya", "sam", "owner"):
        session.say(person)
    session.yes(session.wait(7))
    script.readings[4] = reading(idea(3, "Show the total cost."))
    session.say("priya")
    session.wait(7)
    assert len(session.workshop.versions) == 2

    offer = session.wait(60)
    assert session.workshop.versions == []
    assert "idea-2" not in session.workshop.ideas
    assert isinstance(offer, Offer)
    assert [i.text for i in offer.ideas.values()] == [
        "List the places to visit.",
        "Show the total cost.",
    ]
    session.say("priya")
    session.wait(7)
    assert [line.number for line in script.seen[-1]] == [0, 2, 3, 4]
