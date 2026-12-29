from collections.abc import Iterator
from datetime import UTC, datetime, timedelta

import numpy as np
import pytest

from hemi.audio import CHUNK_SAMPLES, SAMPLE_RATE, Chunk, Samples, seconds
from hemi.consent import Consent, ConsentLedger, Scope
from hemi.listening import ConversationEnded, Event, Heard, listen
from hemi.speakers import SpeakerTracker, SpeakerTurn, SpeechSegment, UnknownSpeakers

START = datetime(2027, 1, 4, 12, tzinfo=UTC)


class LoudIsSpeech:
    """Any chunk with sound in it is speech, and one silent chunk ends the segment."""

    def __init__(self) -> None:
        self.position = 0
        self.open: list[Samples] = []

    def accept(self, samples: Samples) -> list[tuple[int, Samples]]:
        ended: list[tuple[int, Samples]] = []
        if samples.any():
            self.open.append(samples)
        else:
            ended = self._close()
        self.position += len(samples)
        return ended

    def speaking(self) -> bool:
        return bool(self.open)

    def current(self) -> Samples:
        return np.concatenate(self.open)

    def finish(self) -> list[tuple[int, Samples]]:
        ended = self._close()
        self.position = 0
        return ended

    def _close(self) -> list[tuple[int, Samples]]:
        if not self.open:
            return []
        speech = np.concatenate(self.open)
        self.open = []
        return [(self.position - len(speech), speech)]


class SaysLoudness:
    """Speech at level 0.5 is transcribed as "5"."""

    def transcribe(self, samples: Samples) -> str:
        return str(round(float(samples[0]) * 10))


def sound(start: datetime, *parts: tuple[float, float]) -> Iterator[Chunk]:
    """Chunks for (level, seconds) parts, one after another."""
    position = 0
    for level, length in parts:
        for _ in range(round(length * SAMPLE_RATE / CHUNK_SAMPLES)):
            samples = np.full(CHUNK_SAMPLES, level, dtype=np.float32)
            yield Chunk(samples, start + seconds(position))
            position += CHUNK_SAMPLES


def run(
    chunks: Iterator[Chunk], speakers: type[SpeakerTracker] = UnknownSpeakers
) -> tuple[list[Heard], list[ConversationEnded]]:
    events: list[Event] = list(listen(chunks, LoudIsSpeech(), SaysLoudness(), speakers))
    return (
        [e for e in events if isinstance(e, Heard)],
        [e for e in events if isinstance(e, ConversationEnded)],
    )


def near(moment: datetime, offset: float) -> bool:
    return abs(moment - (START + timedelta(seconds=offset))) < timedelta(seconds=0.1)


def test_utterances_carry_the_real_time_they_were_spoken() -> None:
    heard, _ = run(sound(START, (0, 5), (0.5, 1), (0, 5)))
    [utterance] = [h.utterance for h in heard]
    assert utterance.text == "5"
    assert near(utterance.started_at, 5) and near(utterance.ended_at, 6)


def test_speech_still_open_when_sound_ends_is_kept() -> None:
    heard, ended = run(sound(START, (0.5, 1)))
    assert len(heard) == 1 and len(ended) == 1


def test_a_long_silence_starts_a_new_conversation() -> None:
    heard, ended = run(sound(START, (0.5, 1), (0, 30), (0.6, 1), (0, 130), (0.7, 1)))
    assert [[u.text for u in e.utterances] for e in ended] == [["5", "6"], ["7"]]
    assert len({h.utterance.conversation_id for h in heard}) == 2


def test_times_stay_true_after_the_computer_sleeps() -> None:
    def chunks() -> Iterator[Chunk]:
        yield from sound(START, (0.5, 1))
        yield from sound(START + timedelta(hours=1), (0.6, 1))

    heard, ended = run(chunks())
    assert [h.utterance.text for h in heard] == ["5", "6"]
    assert near(heard[0].utterance.ended_at, 1)
    assert near(heard[1].utterance.started_at, 3600)
    assert len(ended) == 2


def test_times_stay_true_through_a_long_quiet_stretch() -> None:
    heard, _ = run(sound(START, (0, 1500), (0.5, 1)))
    assert near(heard[0].utterance.started_at, 1500)


def test_clips_too_short_to_transcribe_honestly_are_dropped() -> None:
    heard, ended = run(sound(START, (0.5, 0.1), (0, 1)))
    assert heard == [] and ended == []


class RecognisedLate:
    """Two voices per segment. Maya is only recognised at the end, and the other never is."""

    def turns(self, segment: SpeechSegment) -> list[SpeakerTurn]:
        half = len(segment.samples) // 2
        return [SpeakerTurn(0, half, "1"), SpeakerTurn(half, len(segment.samples), "2")]

    def people(self) -> dict[str, str | None]:
        return {"1": "maya"}


def test_a_voice_recognised_late_names_its_earlier_words() -> None:
    heard, [ended] = run(sound(START, (0.5, 2)), RecognisedLate)
    assert [h.utterance.person_id for h in heard] == [None, None]
    assert [u.person_id for u in ended.utterances] == ["maya", None]


def test_only_the_consenting_voice_could_be_stored() -> None:
    _, [ended] = run(sound(START, (0.5, 2)), RecognisedLate)
    yes = Consent(
        person_id="maya",
        scope=Scope.TRANSCRIPT,
        granted_at=START - timedelta(days=1),
        expires_at=START + timedelta(days=1),
    )
    stored = ConsentLedger([yes]).storable(ended.utterances, START + timedelta(minutes=5))
    assert [u.diarization_label for u in stored] == ["1"]


def test_nothing_is_storable_without_speaker_recognition() -> None:
    _, [ended] = run(sound(START, (0.5, 2)))
    assert all(u.person_id is None for u in ended.utterances)


class OverlappingTurns(UnknownSpeakers):
    def turns(self, segment: SpeechSegment) -> list[SpeakerTurn]:
        end = len(segment.samples)
        return [SpeakerTurn(0, end, "1"), SpeakerTurn(0, end, "2")]


def test_words_are_never_given_to_two_voices() -> None:
    with pytest.raises(ValueError, match="speaker turns"):
        run(sound(START, (0.5, 2)), OverlappingTurns)
