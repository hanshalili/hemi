"""Decide whether Hemi may act, given what the action does and who asked for it.

Overheard speech is information, never an instruction. Only the owner can instruct Hemi.
"""

from enum import StrEnum

from hemi.models import Model


class Effect(StrEnum):
    PRIVATE = "private"
    """Only the owner sees it and it can be undone: a note, a reminder, a search, a draft."""
    OUTWARD = "outward"
    """Someone else sees it, or it is hard to undo: a message, an invite, a purchase."""


class Origin(StrEnum):
    OWNER_REQUEST = "owner_request"
    """The owner addressed Hemi, and the voice matched or they used the app."""
    HEMI_SUGGESTION = "hemi_suggestion"
    """Hemi inferred it from the owner's own conversation."""
    OVERHEARD = "overheard"
    """Another person, an unknown voice or a device asked for it."""


class Verdict(StrEnum):
    RUN = "run"
    ASK = "ask"
    REFUSE = "refuse"


class Tool(Model):
    name: str
    effect: Effect


def authorize(tool: Tool, origin: Origin) -> Verdict:
    """Outward actions always need the owner's tap in the app, even when their voice asked."""
    if origin is Origin.OVERHEARD:
        return Verdict.REFUSE
    if tool.effect is Effect.OUTWARD:
        return Verdict.ASK
    return Verdict.RUN
