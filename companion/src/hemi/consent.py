"""Decide what Hemi may keep, person by person.

Default deny: a voice Hemi cannot match to a consenting person is never written to storage.
"""

from collections.abc import Iterable
from enum import StrEnum

from pydantic import AwareDatetime

from hemi.models import Model, Utterance


class Scope(StrEnum):
    TRANSCRIPT = "transcript"
    VOICEPRINT = "voiceprint"
    BUILD = "build"
    """Their words may go to Claude, which works out the group's ideas and builds from them."""


class Consent(Model):
    """One person's written yes for one use. Set `revoked_at` to withdraw it."""

    person_id: str
    scope: Scope
    granted_at: AwareDatetime
    expires_at: AwareDatetime
    revoked_at: AwareDatetime | None = None

    def active_at(self, moment: AwareDatetime) -> bool:
        if not self.granted_at <= moment < self.expires_at:
            return False
        return self.revoked_at is None or moment < self.revoked_at


class ConsentLedger:
    def __init__(self, consents: Iterable[Consent] = ()) -> None:
        self._consents = tuple(consents)

    def allows(self, person_id: str, scope: Scope, at: AwareDatetime) -> bool:
        mine = [c for c in self._consents if c.person_id == person_id and c.scope is scope]
        return any(c.active_at(at) for c in mine)

    def storable(self, utterances: Iterable[Utterance], now: AwareDatetime) -> list[Utterance]:
        """The utterances that may be written to storage.

        Consent has to hold both when the words were spoken and now, so a yes does not reach
        back over earlier speech and a withdrawal stops words that are still in memory.
        """
        return [
            u
            for u in utterances
            if u.person_id is not None
            and self.allows(u.person_id, Scope.TRANSCRIPT, u.started_at)
            and self.allows(u.person_id, Scope.TRANSCRIPT, now)
        ]
