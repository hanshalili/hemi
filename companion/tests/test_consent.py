from datetime import UTC, datetime, timedelta

from hemi.consent import Consent, ConsentLedger, Scope
from hemi.models import Utterance

SPOKEN = datetime(2027, 1, 4, 12, tzinfo=UTC)
NOW = SPOKEN + timedelta(minutes=5)


def consent(
    person_id: str = "maya",
    scope: Scope = Scope.TRANSCRIPT,
    granted_at: datetime = SPOKEN - timedelta(days=1),
    expires_at: datetime = SPOKEN + timedelta(days=365),
    revoked_at: datetime | None = None,
) -> Consent:
    return Consent(
        person_id=person_id,
        scope=scope,
        granted_at=granted_at,
        expires_at=expires_at,
        revoked_at=revoked_at,
    )


def said_by(person_id: str | None) -> Utterance:
    return Utterance(
        id="u1",
        conversation_id="c1",
        started_at=SPOKEN,
        ended_at=SPOKEN + timedelta(seconds=2),
        text="hello",
        diarization_label="1",
        person_id=person_id,
    )


def test_consenting_person_is_stored() -> None:
    assert ConsentLedger([consent()]).storable([said_by("maya")], NOW) == [said_by("maya")]


def test_unknown_voice_is_dropped_and_others_are_kept() -> None:
    kept = ConsentLedger([consent()]).storable([said_by(None), said_by("maya")], NOW)
    assert kept == [said_by("maya")]


def test_person_without_consent_is_dropped() -> None:
    assert ConsentLedger([consent()]).storable([said_by("sam")], NOW) == []


def test_voiceprint_consent_does_not_cover_transcripts() -> None:
    assert ConsentLedger([consent(scope=Scope.VOICEPRINT)]).storable([said_by("maya")], NOW) == []


def test_consent_does_not_reach_back() -> None:
    late = consent(granted_at=SPOKEN + timedelta(minutes=1))
    assert ConsentLedger([late]).storable([said_by("maya")], NOW) == []


def test_withdrawal_stops_words_already_in_memory() -> None:
    withdrawn = consent(revoked_at=SPOKEN + timedelta(minutes=1))
    assert ConsentLedger([withdrawn]).storable([said_by("maya")], NOW) == []


def test_expired_consent_is_not_consent() -> None:
    assert ConsentLedger([consent(expires_at=SPOKEN)]).storable([said_by("maya")], NOW) == []


def test_new_consent_after_a_withdrawal_counts() -> None:
    withdrawn = consent(revoked_at=SPOKEN - timedelta(hours=2))
    renewed = consent(granted_at=SPOKEN - timedelta(hours=1))
    assert ConsentLedger([withdrawn, renewed]).storable([said_by("maya")], NOW) != []
