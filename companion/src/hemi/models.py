"""Data shared by every stage of the pipeline."""

from datetime import datetime
from enum import IntEnum, StrEnum
from typing import Annotated

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field


class Model(BaseModel):
    model_config = ConfigDict(frozen=True, extra="forbid")


class Utterance(Model):
    """One turn of speech.

    `diarization_label` is the speech provider's label. It is only meaningful inside one
    conversation. `person_id` is set only after Hemi matched the voice to an enrolled person.
    """

    id: str
    conversation_id: str
    started_at: AwareDatetime
    ended_at: AwareDatetime
    text: str
    diarization_label: str
    person_id: str | None = None


class Category(StrEnum):
    WORK = "work"
    PERSONAL = "personal"
    LOGISTICS = "logistics"
    LEARNING = "learning"
    SMALL_TALK = "small_talk"
    BACKGROUND = "background"
    """TV, music, or strangers nearby. Not the owner's conversation."""


class Importance(IntEnum):
    LOW = 0
    NORMAL = 1
    HIGH = 2
    URGENT = 3


class Signals(Model):
    """What a classifier reports about a conversation. Facts only; `triage` does the ranking."""

    category: Category
    relevance: Annotated[int, Field(ge=0, le=3)]
    """How much it bears on the owner's goals and people. 0 is none, 3 is direct."""
    owner_committed: bool = False
    someone_committed_to_owner: bool = False
    decision_made: bool = False
    due_at: AwareDatetime | None = None
    urgent_wellbeing: bool = False
    """Someone's health or safety needs attention now."""


class Triage(Model):
    category: Category
    importance: Importance
    reasons: tuple[str, ...]
    decided_at: datetime
