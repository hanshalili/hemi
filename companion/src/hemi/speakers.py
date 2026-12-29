"""The place where speaker recognition plugs in."""

from dataclasses import dataclass
from datetime import datetime
from typing import Protocol

from hemi.audio import Samples


@dataclass(frozen=True, eq=False)
class SpeechSegment:
    """A stretch of speech between two pauses. More than one person may speak in it."""

    samples: Samples
    started_at: datetime


@dataclass(frozen=True)
class SpeakerTurn:
    """One voice inside a segment, from sample `start` up to sample `end`."""

    start: int
    end: int
    diarization_label: str
    person_id: str | None = None


class SpeakerTracker(Protocol):
    """Tells voices apart. Hemi makes a new one for each conversation, so labels never carry over.

    A tracker holds voice data, so it must keep it in memory and let it go with the conversation.
    """

    def turns(self, segment: SpeechSegment) -> list[SpeakerTurn]:
        """Split a segment by voice, in order. `person_id` is None until the voice is certain."""
        ...

    def people(self) -> dict[str, str | None]:
        """The current answer for each label, which may correct what `turns` said earlier."""
        ...


class UnknownSpeakers:
    """Used until voice matching exists. It names nobody, so nothing said can be stored."""

    def turns(self, segment: SpeechSegment) -> list[SpeakerTurn]:
        return [SpeakerTurn(0, len(segment.samples), "unknown")]

    def people(self) -> dict[str, str | None]:
        return {}
