"""Build sample conversations whose speakers are known, from the public VOiCES recordings.

VOiCES (CC BY 4.0) replays 300 speakers in four real rooms and records them from across the room,
some with TV, music or chatter playing. We cut their speech into turns and mix a group: people
interrupt, talk over each other and say short things, while strangers talk further away.

Each speaker has two recordings. One teaches Hemi the voice, in a different and quiet room. The
other supplies what they say in the conversation, so no audio is used twice.
"""

import random
import re
import wave
from collections import defaultdict
from dataclasses import dataclass, field
from pathlib import Path

import numpy as np

from hemi.audio import SAMPLE_RATE, Samples

ROOMS = ("rm1", "rm2", "rm3", "rm4")
NOISES = ("none", "babb", "musi", "tele")
CLOSE, FAR = "mc01", "mc05"
SPEECH_LEVEL = 0.05


@dataclass(frozen=True)
class Spoken:
    """Who truly spoke, from sample `start` up to sample `end`."""

    speaker: str
    start: int
    end: int


@dataclass(eq=False)
class Conversation:
    samples: Samples
    spoken: list[Spoken]
    members: list[str]
    guest: str
    """In the group, but Hemi does not know this voice."""
    background: list[str]
    """Strangers talking further away. They are not part of the conversation."""
    enrolled: list[str]
    """Everyone Hemi knows, including people who are not here."""
    room: str
    noise: str
    enrollment: dict[str, Samples] = field(default_factory=dict[str, Samples])


def read(path: Path) -> Samples:
    with wave.open(str(path), "rb") as file:
        pcm = np.frombuffer(file.readframes(file.getnframes()), dtype="<i2")
    return pcm.astype(np.float32) / 32768


def leveled(samples: Samples, level: float = SPEECH_LEVEL) -> Samples:
    return samples * np.float32(level / (float(np.sqrt(np.mean(samples**2))) + 1e-6))


class Voices:
    def __init__(self, folder: Path, split: str) -> None:
        self._speech = folder / "distant-16k" / "speech" / split
        self._utterances: dict[str, list[str]] = defaultdict(list)
        for path in sorted((folder / "source-16k" / split).glob("*/*.wav")):
            found = re.search(r"(sp\d+)-(ch\d+-sg\d+)", path.name)
            assert found
            self._utterances[found[1]].append(found[2])
        self.speakers = sorted(s for s, u in self._utterances.items() if len(u) == 2)

    def clip(self, speaker: str, which: int, room: str, noise: str, mic: str) -> Samples:
        utterance = self._utterances[speaker][which]
        [path] = (self._speech / room / noise / speaker).glob(f"*{utterance}-{mic}-*.wav")
        return leveled(read(path))


def cut(samples: Samples, rng: random.Random) -> list[Samples]:
    """Cut speech into turns of 0.7 to 8 seconds, at the quietest moment nearby."""
    turns: list[Samples] = []
    start = 0
    while len(samples) - start > 0.7 * SAMPLE_RATE:
        want = start + int(min(8, max(0.9, rng.lognormvariate(1.0, 0.6))) * SAMPLE_RATE)
        if len(samples) - want < SAMPLE_RATE:
            turns.append(samples[start:])
            break
        low = want - SAMPLE_RATE // 5
        frames = samples[low : want + SAMPLE_RATE // 5]
        energy = np.convolve(frames**2, np.ones(480, dtype=np.float32), "same")
        end = low + int(np.argmin(energy))
        turns.append(samples[start:end])
        start = end
    return turns


def make(voices: Voices, size: int, seed: int) -> Conversation:
    """A group of `size`: one guest Hemi does not know, two strangers nearby, the rest known."""
    rng = random.Random(f"{size}-{seed}")
    cast = rng.sample(voices.speakers, size + 5)
    members, background, absent = cast[:size], cast[size : size + 2], cast[size + 2 :]
    guest = members[0]
    room, noise, mic = rng.choice(ROOMS), NOISES[seed % len(NOISES)], rng.choice((CLOSE, FAR))
    enrolled = members[1:] + absent
    quiet_room = rng.choice([r for r in ROOMS if r != room])
    enrollment = {p: voices.clip(p, 0, quiet_room, "none", CLOSE) for p in enrolled}

    waiting = {
        p: cut(voices.clip(p, 1, room, noise, mic) * rng.uniform(0.6, 1.4), rng) for p in members
    }
    placed: list[tuple[int, Samples, str]] = []
    now = SAMPLE_RATE
    last = ""
    while any(waiting.values()):
        ready = [p for p, turns in waiting.items() if turns]
        speaker = rng.choice([p for p in ready if p != last] or ready)
        turn = waiting[speaker].pop(0)
        # Mostly a short pause. About one turn in four starts before the last one has ended.
        start = max(0, now + int(rng.gauss(0.25, 0.4) * SAMPLE_RATE))
        placed.append((start, turn, speaker))
        # Sometimes another person says something short while this one is still talking.
        others = [p for p in ready if p != speaker and waiting[p]]
        if others and len(turn) > 2 * SAMPLE_RATE and rng.random() < 0.3:
            other = rng.choice(others)
            length = int(rng.uniform(0.4, 1.0) * SAMPLE_RATE)
            aside, waiting[other][0] = waiting[other][0][:length], waiting[other][0][length:]
            if len(waiting[other][0]) < SAMPLE_RATE // 2:
                waiting[other].pop(0)
            placed.append(
                (start + rng.randrange(SAMPLE_RATE, len(turn) - len(aside)), aside, other)
            )
        now = max(now, start + len(turn))
        last = speaker

    length = now + SAMPLE_RATE
    for stranger in background:
        for turn in cut(voices.clip(stranger, 1, room, noise, FAR), rng):
            start = rng.randrange(0, max(1, length - len(turn)))
            placed.append((start, turn * rng.uniform(0.2, 0.5), stranger))

    samples = np.zeros(length, dtype=np.float32)
    spoken: list[Spoken] = []
    for start, turn, speaker in placed:
        turn = turn[: length - start]
        samples[start : start + len(turn)] += turn
        spoken.append(Spoken(speaker, start, start + len(turn)))
    return Conversation(
        samples=np.clip(samples, -1, 1),
        spoken=spoken,
        members=members,
        guest=guest,
        background=background,
        enrolled=enrolled,
        room=room,
        noise=noise,
        enrollment=enrollment,
    )
