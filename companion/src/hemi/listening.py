"""Turn live sound into finished utterances, grouped into conversations.

Everything stays in memory. A finished conversation is handed over with its best speaker
names, and the next stage decides through `ConsentLedger.storable` what may be kept.
"""

import time
from collections.abc import Callable, Iterable, Iterator
from datetime import datetime, timedelta
from typing import Protocol
from uuid import uuid4

from hemi.audio import SAMPLE_RATE, Chunk, Samples, seconds
from hemi.models import Model, Utterance
from hemi.speakers import SpeakerTracker, SpeechSegment

CONVERSATION_GAP = timedelta(minutes=2)
MAX_CLOCK_DRIFT = timedelta(seconds=1)
MAX_DETECTOR_SAMPLES = 10 * 60 * SAMPLE_RATE
"""Restart the count in a quiet moment, before the microphone's clock and the Mac's drift apart."""
MIN_TURN_SAMPLES = SAMPLE_RATE // 4
"""The transcriber invents words such as "Yeah" for clips shorter than this."""
MIN_PREVIEW_SAMPLES = SAMPLE_RATE
MIN_PREVIEW_WAIT = 0.7


class SpeechDetector(Protocol):
    """Finds speech in a stream. Positions count samples since the start or the last `finish`."""

    def accept(self, samples: Samples) -> list[tuple[int, Samples]]:
        """Take more sound and return the segments that have just ended."""
        ...

    def speaking(self) -> bool:
        """Whether a segment is open."""
        ...

    def current(self) -> Samples:
        """The speech heard so far in the open segment."""
        ...

    def finish(self) -> list[tuple[int, Samples]]:
        """End any open segment, return it and start again from zero."""
        ...


class Transcriber(Protocol):
    def transcribe(self, samples: Samples) -> str: ...


class Preview(Model):
    """A guess at words still being spoken. For the live view only: never store or act on it."""

    text: str


class Heard(Model):
    """A finished utterance. Its `person_id` may still change before the conversation ends."""

    utterance: Utterance


class ConversationEnded(Model):
    utterances: tuple[Utterance, ...]


type Event = Preview | Heard | ConversationEnded


class _Conversation:
    def __init__(self, speakers: SpeakerTracker) -> None:
        self.id = uuid4().hex
        self.speakers = speakers
        self.utterances: list[Utterance] = []

    def hear(self, segment: SpeechSegment, transcriber: Transcriber) -> Iterator[Heard]:
        previous_end = 0
        for turn in self.speakers.turns(segment):
            if not previous_end <= turn.start < turn.end <= len(segment.samples):
                raise ValueError("speaker turns must be in order and inside their segment")
            previous_end = turn.end
            if turn.end - turn.start < MIN_TURN_SAMPLES:
                continue
            text = transcriber.transcribe(segment.samples[turn.start : turn.end])
            if not text:
                continue
            utterance = Utterance(
                id=uuid4().hex,
                conversation_id=self.id,
                started_at=segment.started_at + seconds(turn.start),
                ended_at=segment.started_at + seconds(turn.end),
                text=text,
                diarization_label=turn.diarization_label,
                person_id=turn.person_id,
            )
            self.utterances.append(utterance)
            yield Heard(utterance=utterance)

    def end(self) -> ConversationEnded:
        people = self.speakers.people()
        return ConversationEnded(
            utterances=tuple(
                u.model_copy(update={"person_id": people.get(u.diarization_label, u.person_id)})
                for u in self.utterances
            )
        )


def listen(
    chunks: Iterable[Chunk],
    detector: SpeechDetector,
    transcriber: Transcriber,
    new_speakers: Callable[[], SpeakerTracker],
) -> Iterator[Event]:
    """Yield events until the sound ends. Two minutes without speech ends a conversation."""
    conversation: _Conversation | None = None
    anchor: datetime | None = None
    """The real time of the detector's sample zero."""
    accepted = 0
    last_speech: datetime | None = None
    preview_due = 0.0

    def heard(segments: list[tuple[int, Samples]], start: datetime) -> Iterator[Event]:
        nonlocal conversation, last_speech
        for position, samples in segments:
            segment = SpeechSegment(samples, start + seconds(position))
            conversation = conversation or _Conversation(new_speakers())
            yield from conversation.hear(segment, transcriber)
            last_speech = segment.started_at + seconds(len(samples))

    for chunk in chunks:
        # The Mac slept, or sound was dropped. Close the open segment so times stay true.
        if anchor and abs(chunk.started_at - (anchor + seconds(accepted))) > MAX_CLOCK_DRIFT:
            yield from heard(detector.finish(), anchor)
            anchor = None

        # Checked before taking the new sound, so words after a long gap start afresh.
        if last_speech and not detector.speaking():
            over = chunk.started_at - last_speech >= CONVERSATION_GAP
            if over and conversation and conversation.utterances:
                yield conversation.end()
            if over:
                conversation = last_speech = None
        if anchor and accepted >= MAX_DETECTOR_SAMPLES and not detector.speaking():
            yield from heard(detector.finish(), anchor)
            anchor = None
        if anchor is None:
            anchor, accepted = chunk.started_at, 0

        finished = detector.accept(chunk.samples)
        accepted += len(chunk.samples)
        yield from heard(finished, anchor)

        if detector.speaking() and time.monotonic() >= preview_due:
            speech = detector.current()
            if len(speech) < MIN_PREVIEW_SAMPLES:
                continue
            began = time.monotonic()
            text = transcriber.transcribe(speech)
            # Rest for twice as long as it took, so a slow computer keeps up.
            took = time.monotonic() - began
            preview_due = time.monotonic() + max(MIN_PREVIEW_WAIT, 2 * took)
            if text:
                yield Preview(text=text)

    if anchor:
        yield from heard(detector.finish(), anchor)
    if conversation and conversation.utterances:
        yield conversation.end()
