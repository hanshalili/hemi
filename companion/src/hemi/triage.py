"""Turn classifier signals into an importance level.

The model reports facts and this code ranks them, so the same facts always get the same rank
and a rank can always be explained. Importance orders and surfaces memories. It never deletes.
"""

from datetime import datetime, timedelta

from hemi.models import Category, Importance, Signals, Triage

DUE_SOON = timedelta(hours=24)


def triage(signals: Signals, now: datetime) -> Triage:
    reasons: list[str] = []

    def result(importance: Importance) -> Triage:
        return Triage(
            category=signals.category,
            importance=importance,
            reasons=tuple(reasons),
            decided_at=now,
        )

    if signals.category is Category.BACKGROUND:
        reasons.append("background audio, not the owner's conversation")
        return result(Importance.LOW)

    if signals.urgent_wellbeing:
        reasons.append("someone's health or safety needs attention now")
        return result(Importance.URGENT)

    has_outcome = False
    for present, reason in (
        (signals.owner_committed, "the owner made a commitment"),
        (signals.someone_committed_to_owner, "someone made a commitment to the owner"),
        (signals.decision_made, "a decision was made"),
    ):
        if present:
            has_outcome = True
            reasons.append(reason)

    if signals.due_at is not None and has_outcome and signals.due_at <= now + DUE_SOON:
        reasons.append("it is due within 24 hours or already late")
        return result(Importance.URGENT)

    if has_outcome:
        return result(Importance.HIGH)

    if signals.relevance == 3:
        reasons.append("directly relevant to the owner")
        return result(Importance.HIGH)

    if signals.relevance == 0 or signals.category is Category.SMALL_TALK:
        reasons.append("little bearing on the owner's goals")
        return result(Importance.LOW)

    reasons.append("some bearing on the owner's goals")
    return result(Importance.NORMAL)
