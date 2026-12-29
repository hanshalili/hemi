"""Replay a typed conversation as if Hemi had heard it. For trying things out and for evals.

Each line is `Name: what they said`, and a blank line is a pause. The names count as people
Hemi recognised and who agreed, which is only true because the owner typed the file.
"""

from collections.abc import Callable
from datetime import datetime, timedelta

from hemi.actions import Origin
from hemi.consent import Consent, ConsentLedger, Scope
from hemi.models import Utterance
from hemi.workshop import ClaudeError, Mind, NotSignedIn, Offer, Version, Workshop

LINE = timedelta(seconds=3)
BLANK_LINE = timedelta(seconds=10)


class TranscriptError(Exception):
    pass


def replay(
    text: str,
    mind: Mind,
    approve: Callable[[Offer], bool],
    start: datetime,
    after_tick: Callable[[Workshop, Version | None], None] = lambda workshop, version: None,
    report: Callable[[str], None] = lambda message: None,
) -> Workshop:
    lines = [line.strip() for line in text.splitlines()]
    for number, line in enumerate(lines, 1):
        name, colon, said = line.partition(":")
        if line and not (colon and name.strip() and said.strip()):
            raise TranscriptError(f"Line {number} is not `Name: what they said`.")
    people = {line.partition(":")[0].strip().lower() for line in lines if line}
    day = timedelta(days=1)
    ledger = ConsentLedger(
        Consent(person_id=p, scope=scope, granted_at=start - day, expires_at=start + day)
        for p in people
        for scope in (Scope.TRANSCRIPT, Scope.BUILD)
    )
    workshop = Workshop(ledger, mind)
    now = start

    def tick(ended: bool = False) -> None:
        try:
            result = workshop.tick(now, ended)
            if isinstance(result, Offer):
                result = workshop.answer(result, approve(result), Origin.OWNER_REQUEST, now)
        except NotSignedIn:
            raise
        except ClaudeError as error:
            report(f"{error} Hemi will try again.")
            result = None
        after_tick(workshop, result)

    for number, line in enumerate(lines):
        if not line:
            now += BLANK_LINE
            tick()
            continue
        name, _, said = line.partition(":")
        person = name.strip().lower()
        workshop.hear(
            Utterance(
                id=f"line-{number}",
                conversation_id="transcript",
                started_at=now,
                ended_at=now + LINE,
                text=said.strip(),
                diarization_label=person,
                person_id=person,
            )
        )
        now += LINE
        tick()
    now += BLANK_LINE
    tick(ended=True)
    return workshop
