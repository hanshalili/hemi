"""Follow each voice through one conversation and name the ones Hemi knows.

Two rules shape this file. A wrong name is worse than no name, so a voice is named only when it
clears a minimum score and clearly beats the next person. And an unknown voice is remembered only
until the conversation ends, so this object must not outlive it.

Hemi describes the voice in a short window several times a second, then finds the likeliest path
through the voices it has met: staying with one voice is free and changing voice costs something.
It does this twice. While people talk, it uses what it has heard so far, so early names are
guesses. When the conversation ends, `people` goes over all of it again with everything it heard.
"""

from collections.abc import Sequence
from dataclasses import dataclass
from itertools import pairwise

import numpy as np
from numpy.typing import NDArray

from hemi.audio import SAMPLE_RATE, Samples
from hemi.identity.voiceprint import Embedder, Embedding, Voiceprint, unit
from hemi.speakers import SpeakerTurn, SpeechSegment

OTHER = -1
"""Nobody Hemi has met in this conversation, or a blend of people."""


@dataclass(frozen=True)
class Limits:
    """Tuned on sample conversations in `evals/speakers`. They depend on the voice model."""

    window: float = 1.5
    """Seconds of sound used to describe the voice at one moment."""
    hop: float = 0.25
    """Seconds between two moments."""
    other: float = 0.35
    """A window less like every known voice than this belongs to none of them."""
    switch: float = 0.15
    """What a change of speaker costs. Higher means fewer, surer changes."""
    same_window: float = 0.5
    """How alike two windows must be to count as one new voice."""
    new_voice_windows: int = 4
    """How many windows must agree before Hemi decides that somebody new is talking."""
    learn: float = 0.40
    """A window at least this like its voice teaches Hemi more about that voice."""
    trust_print: float = 8.0
    """How many windows a voiceprint is worth as a first guess at a voice."""
    name: float = 0.5
    """How alike a voice and a voiceprint must be before Hemi uses the name."""
    margin: float = 0.15
    """How far the best person must be ahead of the second."""
    min_to_name: float = 3.0
    """Seconds of one voice needed before Hemi uses a name."""
    quiet: float = 0.25
    """A window this much quieter than the loud parts of its segment tells Hemi nothing."""
    passes: int = 4
    """How many times `people` goes back over the conversation."""
    same_voice: float = 0.6
    """Two voices this alike at the end of a conversation are one person."""
    agree: float = 0.8
    """The share of a turn that must be one voice for the turn to get that voice's name."""


@dataclass(eq=False)
class _Voice:
    total: NDArray[np.float32]
    """The sum of the windows heard from this voice in this conversation."""
    windows: int = 0
    expected: Embedding | None = None
    """The voiceprint of someone Hemi knows, used as a first guess until the voice is heard."""

    def centre(self, trust: float) -> Embedding:
        if self.expected is None:
            return unit(self.total)
        return unit(self.total + trust * self.expected)


@dataclass(eq=False)
class _Heard:
    """What Hemi keeps of one segment until the conversation ends. No sound, only descriptions."""

    vectors: list[Embedding | None]
    turns: list[tuple[int, int, str]]
    """Each turn's first window, the window after its last, and its label."""


class VoiceTracker:
    def __init__(
        self,
        embedder: Embedder,
        voiceprints: Sequence[Voiceprint],
        limits: Limits | None = None,
    ) -> None:
        if any(v.model != embedder.model for v in voiceprints):
            raise ValueError("a voiceprint was made by another model, so it cannot be compared")
        self._embedder = embedder
        self._limits = limits or Limits()
        self._people = [v.person_id for v in voiceprints]
        self._prints = [np.asarray(v.vector, dtype=np.float32) for v in voiceprints]
        self._voices = [_Voice(np.zeros_like(p), expected=p) for p in self._prints]
        self._heard: list[_Heard] = []
        self._turn_count = 0

    def turns(self, segment: SpeechSegment) -> list[SpeakerTurn]:
        samples, limits = segment.samples, self._limits
        hop = int(limits.hop * SAMPLE_RATE)
        half = int(limits.window * SAMPLE_RATE) // 2
        centres = list(range(min(half, len(samples) // 2), max(1, len(samples) - hop), hop))

        vectors: list[Embedding | None] = []
        loudness = [_loudness(samples[max(0, c - half) : c + half]) for c in centres]
        floor = limits.quiet * float(np.percentile(loudness, 90)) if loudness else 0.0
        for centre, loud in zip(centres, loudness, strict=True):
            window = samples[max(0, centre - half) : centre + half]
            usable = loud > floor and len(window) >= SAMPLE_RATE // 2
            vectors.append(self._embedder.embed(window) if usable else None)

        path = self._path(vectors, self._centres(self._voices))
        for _ in range(3):
            fresh = self._new_voices([v for v, s in zip(vectors, path, strict=True) if s == OTHER])
            if not fresh:
                break
            self._voices += fresh
            path = self._path(vectors, self._centres(self._voices))
        settled = self._settled(vectors, path, self._centres(self._voices))
        for voice, group in zip(self._voices, settled, strict=True):
            if group:
                voice.total = voice.total + np.sum(group, axis=0)
                voice.windows += len(group)

        heard = _Heard(vectors, [])
        self._heard.append(heard)
        runs = _runs(path)
        # A turn changes halfway between the last window of one voice and the first of the next.
        changes = [(centres[a[1] - 1] + centres[b[0]]) // 2 for a, b in pairwise(runs)]
        edges = [0, *changes, len(samples)]

        turns: list[SpeakerTurn] = []
        for (first, last, state), start, end in zip(runs, edges, edges[1:], strict=False):
            if start >= end:
                continue
            self._turn_count += 1
            # Every turn has its own label, so that `people` can correct each one by itself.
            label = f"turn {self._turn_count}"
            heard.turns.append((first, last, label))
            guess = None if state == OTHER else self._name(self._voices[state])
            turns.append(SpeakerTurn(start, end, label, guess))
        if not turns:
            self._turn_count += 1
            turns.append(SpeakerTurn(0, len(samples), f"turn {self._turn_count}"))
        return turns

    def people(self) -> dict[str, str | None]:
        limits = self._limits
        voices = [_Voice(v.total, v.windows, v.expected) for v in self._voices]
        centres = self._centres(voices)
        paths = [self._path(h.vectors, centres) for h in self._heard]
        for _ in range(limits.passes):
            for voice in voices:
                voice.total, voice.windows = np.zeros_like(voice.total), 0
            unplaced: list[Embedding | None] = []
            for heard, path in zip(self._heard, paths, strict=True):
                unplaced += [v for v, s in zip(heard.vectors, path, strict=True) if s == OTHER]
                settled = self._settled(heard.vectors, path, centres)
                for voice, group in zip(voices, settled, strict=True):
                    if group:
                        voice.total = voice.total + np.sum(group, axis=0)
                        voice.windows += len(group)
            voices += self._new_voices(unplaced)
            voices = self._merged([v for v in voices if v.windows or v.expected is not None])
            centres = self._centres(voices)
            paths = [self._path(h.vectors, centres) for h in self._heard]

        names = [self._name(v) for v in voices]
        people: dict[str, str | None] = {}
        for heard, path in zip(self._heard, paths, strict=True):
            for first, last, label in heard.turns:
                usable = [v is not None for v in heard.vectors[first:last]]
                states = [s for s, ok in zip(path[first:last], usable, strict=True) if ok]
                people[label] = None
                if states:
                    top = max(set(states), key=states.count)
                    if top != OTHER and states.count(top) >= limits.agree * len(states):
                        people[label] = names[top]
        return people

    def _centres(self, voices: Sequence[_Voice]) -> list[Embedding]:
        return [v.centre(self._limits.trust_print) for v in voices]

    def _path(self, vectors: Sequence[Embedding | None], centres: Sequence[Embedding]) -> list[int]:
        """The likeliest voice for each window. `OTHER` when it is none of the known ones."""
        if not vectors:
            return []
        states = [OTHER, *range(len(centres))]
        scores = np.full((len(vectors), len(states)), self._limits.other, dtype=np.float32)
        for row, vector in enumerate(vectors):
            if vector is not None:
                scores[row, 1:] = [float(vector @ c) for c in centres]
        best = scores[0].copy()
        came_from = np.zeros(scores.shape, dtype=np.int64)
        for row in range(1, len(vectors)):
            change = float(best.max()) - self._limits.switch
            came_from[row] = np.where(best >= change, np.arange(len(states)), int(best.argmax()))
            best = np.maximum(best, change) + scores[row]
        path = [int(best.argmax())]
        for row in range(len(vectors) - 1, 0, -1):
            path.append(int(came_from[row, path[-1]]))
        return [states[i] for i in reversed(path)]

    def _settled(
        self, vectors: Sequence[Embedding | None], path: Sequence[int], centres: Sequence[Embedding]
    ) -> list[list[Embedding]]:
        """For each voice, the windows that are surely its own: well inside a turn and alike."""
        groups: list[list[Embedding]] = [[] for _ in centres]
        for i, (vector, state) in enumerate(zip(vectors, path, strict=True)):
            around = path[max(0, i - 2) : i + 3]
            if vector is None or state == OTHER or around.count(state) != len(around):
                continue
            if float(vector @ centres[state]) >= self._limits.learn:
                groups[state].append(vector)
        return groups

    def _new_voices(self, unplaced: Sequence[Embedding | None]) -> list[_Voice]:
        """Group the windows that fit no known voice. A big enough group is somebody new."""
        groups: list[list[Embedding]] = [[v] for v in unplaced if v is not None]
        while len(groups) > 1:
            centres = np.stack([unit(np.sum(g, axis=0)) for g in groups])
            alike = centres @ centres.T
            np.fill_diagonal(alike, -1)
            a, b = divmod(int(alike.argmax()), len(groups))
            if alike[a, b] < self._limits.same_window:
                break
            groups[a] += groups.pop(b)
        return [
            _Voice(np.sum(g, axis=0), len(g))
            for g in groups
            if len(g) >= self._limits.new_voice_windows
        ]

    def _merged(self, voices: list[_Voice]) -> list[_Voice]:
        """Join voices that turned out to be one person."""
        voices = list(voices)
        while True:
            pairs = [
                (float(unit(a.total) @ unit(b.total)), i, j)
                for i, a in enumerate(voices)
                for j, b in enumerate(voices[:i])
                if a.windows and b.windows and (a.expected is None or b.expected is None)
            ]
            if not pairs or max(pairs)[0] < self._limits.same_voice:
                return voices
            _, i, j = max(pairs)
            a, b = voices[i], voices[j]
            voices[j] = _Voice(a.total + b.total, a.windows + b.windows, a.expected or b.expected)
            voices.pop(i)

    def _name(self, voice: _Voice) -> str | None:
        heard = voice.windows * self._limits.hop
        if not self._prints or heard < self._limits.min_to_name:
            return None
        evidence = unit(voice.total)
        scores = np.array([float(p @ evidence) for p in self._prints])
        best = int(np.argmax(scores))
        others = [s for p, s in zip(self._people, scores, strict=True) if p != self._people[best]]
        runner_up = max(others, default=-1.0)
        sure = scores[best] >= self._limits.name and scores[best] - runner_up >= self._limits.margin
        return self._people[best] if sure else None


def _runs(path: Sequence[int]) -> list[tuple[int, int, int]]:
    runs: list[tuple[int, int, int]] = []
    for i, state in enumerate(path):
        if runs and runs[-1][2] == state:
            runs[-1] = (runs[-1][0], i + 1, state)
        else:
            runs.append((i, i + 1, state))
    return runs


def _loudness(samples: Samples) -> float:
    return float(np.sqrt(np.mean(samples**2))) if len(samples) else 0.0
