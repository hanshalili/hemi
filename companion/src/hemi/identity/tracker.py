"""Follow each voice through one conversation and name the ones Hemi knows.

Two rules shape this file. A wrong name is worse than no name, so a voice is named only when it
clears a minimum score and clearly beats the next person. And an unknown voice is remembered only
until the conversation ends, so this object must not outlive it.
"""

from collections.abc import Sequence
from dataclasses import dataclass, field

import numpy as np

from hemi.audio import SAMPLE_RATE, Samples
from hemi.identity.splitter import Piece, Splitter
from hemi.identity.voiceprint import Embedder, Embedding, Voiceprint, unit
from hemi.speakers import SpeakerTurn, SpeechSegment


@dataclass(frozen=True)
class Limits:
    """Tuned on sample conversations in `evals/speakers`. They depend on the voice model."""

    same_voice: float = 0.45
    """How alike a clip and a voice in this conversation must be to count as one voice."""
    name: float = 0.45
    """How alike a voice and a voiceprint must be before Hemi uses the name."""
    margin: float = 0.10
    """How far the best person must be ahead of the second."""
    min_clip: float = 0.5
    """Seconds of speech needed to describe a voice at all."""
    min_new_voice: float = 1.5
    """Seconds of speech needed to decide that somebody new is talking."""
    min_to_name: float = 1.5
    """Seconds of one voice needed before Hemi uses a name."""


@dataclass(eq=False)
class _Clip:
    vector: Embedding
    seconds: float


@dataclass(eq=False)
class _Voice:
    label: str
    clips: list[_Clip] = field(default_factory=list[_Clip])

    @property
    def seconds(self) -> float:
        return sum(c.seconds for c in self.clips)

    @property
    def vector(self) -> Embedding:
        return unit(np.sum([c.vector * c.seconds for c in self.clips], axis=0))


class VoiceTracker:
    def __init__(
        self,
        splitter: Splitter,
        embedder: Embedder,
        voiceprints: Sequence[Voiceprint],
        limits: Limits | None = None,
    ) -> None:
        if any(v.model != embedder.model for v in voiceprints):
            raise ValueError("a voiceprint was made by another model, so it cannot be compared")
        self._splitter = splitter
        self._embedder = embedder
        self._limits = limits or Limits()
        self._people = [v.person_id for v in voiceprints]
        self._prints = [np.asarray(v.vector, dtype=np.float32) for v in voiceprints]
        self._voices: list[_Voice] = []
        self._unclear: list[_Voice] = []

    def turns(self, segment: SpeechSegment) -> list[SpeakerTurn]:
        pieces = self._splitter.split(segment.samples)
        if not pieces:
            return [SpeakerTurn(0, len(segment.samples), self._new_unclear(None).label)]
        labels = self._label(segment.samples, pieces)
        people = self.people()
        turns: list[SpeakerTurn] = []
        for piece in pieces:
            # Several people at once: the words cannot be given to one of them.
            alone = len(piece.voices) == 1
            label = labels[piece.voices[0]] if alone else self._new_unclear(None).label
            if turns and turns[-1].diarization_label == label:
                turns[-1] = SpeakerTurn(turns[-1].start, piece.end, label, people.get(label))
            else:
                turns.append(SpeakerTurn(piece.start, piece.end, label, people.get(label)))
        return turns

    def people(self) -> dict[str, str | None]:
        names: dict[str, str | None] = {v.label: self._name(v) for v in self._voices}
        for lone in self._unclear:
            names[lone.label] = None
            if lone.clips:
                # Too short to stand alone, but it may match a voice that is certain by now.
                match = self._closest(lone.clips[0], self._voices)
                if match:
                    names[lone.label] = names[match.label]
        return names

    def _label(self, samples: Samples, pieces: Sequence[Piece]) -> dict[int, str]:
        clips: dict[int, _Clip | None] = {}
        for voice in sorted({p.voices[0] for p in pieces if len(p.voices) == 1}):
            alone = [samples[p.start : p.end] for p in pieces if p.voices == (voice,)]
            joined = np.concatenate(alone)
            seconds = len(joined) / SAMPLE_RATE
            long_enough = seconds >= self._limits.min_clip
            clips[voice] = _Clip(self._embedder.embed(joined), seconds) if long_enough else None

        labels: dict[int, str] = {}
        taken: dict[int, set[str]] = {}
        # The longest clips are the surest, so they choose their voice first.
        for number, clip in sorted(clips.items(), key=lambda i: -(i[1].seconds if i[1] else 0)):
            window = taken.setdefault(number // 3, set())
            # Two voices told apart inside one window are two people.
            free = [v for v in self._voices if v.label not in window]
            voice = self._closest(clip, free) if clip else None
            if voice and clip:
                if clip.seconds >= self._limits.min_new_voice:
                    voice.clips.append(clip)
            elif clip and clip.seconds >= self._limits.min_new_voice:
                voice = _Voice(f"voice {len(self._voices) + 1}", [clip])
                self._voices.append(voice)
            else:
                voice = self._new_unclear(clip)
            window.add(voice.label)
            labels[number] = voice.label
        return labels

    def _closest(self, clip: _Clip, voices: Sequence[_Voice]) -> _Voice | None:
        if not voices:
            return None
        scores = [float(clip.vector @ v.vector) for v in voices]
        best = int(np.argmax(scores))
        return voices[best] if scores[best] >= self._limits.same_voice else None

    def _name(self, voice: _Voice) -> str | None:
        if not self._prints or voice.seconds < self._limits.min_to_name:
            return None
        scores = np.array([float(p @ voice.vector) for p in self._prints])
        best = int(np.argmax(scores))
        others = [s for p, s in zip(self._people, scores, strict=True) if p != self._people[best]]
        runner_up = max(others, default=-1.0)
        sure = scores[best] >= self._limits.name and scores[best] - runner_up >= self._limits.margin
        return self._people[best] if sure else None

    def _new_unclear(self, clip: _Clip | None) -> _Voice:
        voice = _Voice(f"unclear {len(self._unclear) + 1}", [clip] if clip else [])
        self._unclear.append(voice)
        return voice
