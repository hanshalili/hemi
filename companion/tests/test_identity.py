from datetime import UTC, datetime, timedelta
from itertools import pairwise

import numpy as np
import pytest

from hemi.audio import SAMPLE_RATE, Samples
from hemi.consent import Consent, ConsentLedger, Scope
from hemi.identity.tracker import VoiceTracker
from hemi.identity.voiceprint import Embedding, EnrollmentError, Voiceprint, enroll, unit
from hemi.speakers import SpeakerTurn, SpeechSegment

NOW = datetime(2027, 1, 4, 12, tzinfo=UTC)
MAYA, SAM, STRANGER = 0, 1, 2


class PitchIsVoice:
    """A pretend voice model. A voice is a steady level, and each level has its own direction."""

    model = "pretend"

    def embed(self, samples: Samples) -> Embedding:
        vector = np.zeros(8, dtype=np.float32)
        for level in np.round(samples * 10).astype(int):
            vector[level] += 1
        return unit(vector)


def voice(who: int, seconds: float) -> Samples:
    return np.full(int(seconds * SAMPLE_RATE), (who + 1) / 10, dtype=np.float32)


def blend(a: int, b: int) -> Embedding:
    vector = np.zeros(8, dtype=np.float32)
    vector[a + 1] = vector[b + 1] = 1
    return unit(vector)


def voiceprint(person_id: str, who: int, model: str = "pretend") -> Voiceprint:
    vector = tuple(float(x) for x in PitchIsVoice().embed(voice(who, 1)))
    return Voiceprint(person_id=person_id, model=model, vector=vector, enrolled_at=NOW)


def tracker(*voiceprints: Voiceprint) -> VoiceTracker:
    return VoiceTracker(PitchIsVoice(), voiceprints or [voiceprint("maya", MAYA)])


def hear(tracker: VoiceTracker, *parts: Samples) -> list[SpeakerTurn]:
    return tracker.turns(SpeechSegment(np.concatenate(parts), NOW))


def final_names(tracker: VoiceTracker, turns: list[SpeakerTurn]) -> list[str | None]:
    people = tracker.people()
    return [people[t.diarization_label] for t in turns]


def test_known_voice_gets_its_name() -> None:
    hemi = tracker(voiceprint("maya", MAYA), voiceprint("sam", SAM))
    turns = hear(hemi, voice(SAM, 6))
    assert final_names(hemi, turns) == ["sam"]


def test_stranger_is_never_named() -> None:
    hemi = tracker(voiceprint("maya", MAYA), voiceprint("sam", SAM))
    turns = hear(hemi, voice(STRANGER, 10))
    assert [t.person_id for t in turns] == [None]
    assert final_names(hemi, turns) == [None]


def test_nobody_is_named_when_nobody_is_enrolled() -> None:
    hemi = VoiceTracker(PitchIsVoice(), [])
    assert final_names(hemi, hear(hemi, voice(MAYA, 6))) == [None]


def test_segment_is_split_where_the_speaker_changes() -> None:
    hemi = tracker(voiceprint("maya", MAYA), voiceprint("sam", SAM))
    turns = hear(hemi, voice(MAYA, 6), voice(SAM, 6), voice(STRANGER, 6))
    assert final_names(hemi, turns) == ["maya", "sam", None]
    changes = [t.start / SAMPLE_RATE for t in turns[1:]]
    assert changes == pytest.approx([6, 12], abs=0.5)  # pyright: ignore[reportUnknownMemberType]


def test_turns_are_in_order_and_cover_the_segment() -> None:
    hemi = tracker()
    turns = hear(hemi, voice(MAYA, 3), voice(STRANGER, 4), voice(MAYA, 2))
    assert turns[0].start == 0
    assert turns[-1].end == 9 * SAMPLE_RATE
    assert all(a.end == b.start for a, b in pairwise(turns))


def test_every_turn_has_its_own_label() -> None:
    hemi = tracker()
    turns = hear(hemi, voice(MAYA, 4), voice(STRANGER, 4)) + hear(hemi, voice(MAYA, 4))
    labels = [t.diarization_label for t in turns]
    assert len(set(labels)) == len(labels)


def test_a_few_words_are_named_once_the_voice_is_known() -> None:
    hemi = tracker()
    early = hear(hemi, voice(MAYA, 1.5))
    assert [t.person_id for t in early] == [None]
    hear(hemi, voice(MAYA, 8))
    assert final_names(hemi, early) == ["maya"]


def test_voice_that_fits_two_people_is_left_unnamed() -> None:
    twin = tuple(float(x) for x in blend(MAYA, SAM))
    alike = [
        Voiceprint(person_id="maya", model="pretend", vector=twin, enrolled_at=NOW),
        Voiceprint(person_id="mia", model="pretend", vector=twin, enrolled_at=NOW),
    ]
    hemi = VoiceTracker(PitchIsVoice(), alike)
    turns = hear(hemi, voice(MAYA, 3), voice(SAM, 3), voice(MAYA, 3), voice(SAM, 3))
    assert set(final_names(hemi, turns)) == {None}


def test_empty_segment_names_nobody() -> None:
    hemi = tracker()
    turns = hear(hemi, np.zeros(SAMPLE_RATE // 10, dtype=np.float32))
    assert [(t.start, t.end, t.person_id) for t in turns] == [(0, SAMPLE_RATE // 10, None)]


def test_voiceprint_from_another_model_is_refused() -> None:
    with pytest.raises(ValueError, match="another model"):
        tracker(voiceprint("maya", MAYA, model="older"))


def consent(scope: Scope) -> ConsentLedger:
    granted, expires = NOW - timedelta(days=1), NOW + timedelta(days=365)
    return ConsentLedger(
        [Consent(person_id="maya", scope=scope, granted_at=granted, expires_at=expires)]
    )


def test_enrolling_makes_a_voiceprint_tied_to_its_model() -> None:
    made = enroll("maya", voice(MAYA, 12), PitchIsVoice(), consent(Scope.VOICEPRINT), NOW)
    assert (made.person_id, made.model) == ("maya", "pretend")
    assert made == voiceprint("maya", MAYA)


def test_enrolling_needs_voiceprint_consent() -> None:
    with pytest.raises(EnrollmentError, match="not agreed"):
        enroll("maya", voice(MAYA, 12), PitchIsVoice(), consent(Scope.TRANSCRIPT), NOW)


def test_enrolling_needs_enough_speech() -> None:
    with pytest.raises(EnrollmentError, match="at least"):
        enroll("maya", voice(MAYA, 3), PitchIsVoice(), consent(Scope.VOICEPRINT), NOW)
