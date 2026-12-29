"""Compare what Hemi said with who truly spoke, ten milliseconds at a time."""

from collections import Counter
from collections.abc import Mapping, Sequence
from dataclasses import dataclass

import numpy as np
from conversations import Conversation

from hemi.audio import SAMPLE_RATE
from hemi.speakers import SpeakerTurn

STEP = SAMPLE_RATE // 100


@dataclass
class Score:
    """Seconds of speech, by what happened to them."""

    known_right: float = 0
    known_unsure: float = 0
    known_wrong: float = 0
    """A person Hemi knows was called by someone else's name. The worst mistake."""
    known_missed: float = 0
    """Speech Hemi did not hear at all."""
    guest_unnamed: float = 0
    guest_named: float = 0
    background_unnamed: float = 0
    background_named: float = 0
    overlap_right: float = 0
    overlap_unsure: float = 0
    overlap_wrong: float = 0
    apart: float = 0
    """Group speech under the label that mostly belongs to its speaker, named or not."""
    group: float = 0

    def __iadd__(self, other: "Score") -> "Score":
        for name, value in vars(other).items():
            setattr(self, name, getattr(self, name) + value)
        return self

    @property
    def accuracy(self) -> float:
        """Of the times Hemi used a name for one person talking alone, how often it was right."""
        named = self.known_right + self.known_wrong + self.guest_named + self.background_named
        return self.known_right / named if named else 0.0

    @property
    def coverage(self) -> float:
        """Of the speech by people Hemi knows, how much it named rightly."""
        known = self.known_right + self.known_unsure + self.known_wrong + self.known_missed
        return self.known_right / known if known else 0.0


def score(
    talk: Conversation,
    heard: Sequence[tuple[int, SpeakerTurn]],
    people: Mapping[str, str | None],
) -> Score:
    """`heard` holds each turn with the position of its segment. `people` is the final answer."""
    steps = len(talk.samples) // STEP + 1
    truth: list[set[str]] = [set() for _ in range(steps)]
    for s in talk.spoken:
        voice = talk.samples[s.start : s.end]
        loud = 0.15 * float(np.sqrt(np.mean(voice**2)))
        for i in range(s.start // STEP, s.end // STEP):
            # Pauses inside a turn are nobody's speech.
            around = talk.samples[max(0, i - 10) * STEP : (i + 10) * STEP]
            if float(np.sqrt(np.mean(around**2))) >= loud:
                truth[i].add(s.speaker)
    label: list[str | None] = [None] * steps
    for offset, turn in heard:
        for i in range((offset + turn.start) // STEP, min(steps, (offset + turn.end) // STEP)):
            label[i] = turn.diarization_label

    result = Score()
    group = set(talk.members)
    known = group - {talk.guest}
    shares: dict[str, Counter[str]] = {}
    tick = STEP / SAMPLE_RATE
    for who, said in zip(truth, label, strict=True):
        front = who & group
        name = people.get(said) if said else None
        if not who:
            continue
        if len(front) > 1:
            outcome = "unsure" if name is None else "right" if name in front else "wrong"
            key = f"overlap_{outcome}"
        elif not front:
            key = "background_unnamed" if name is None else "background_named"
        else:
            [speaker] = front
            result.group += tick
            if said:
                shares.setdefault(said, Counter())[speaker] += 1
            if speaker == talk.guest:
                key = "guest_unnamed" if name is None else "guest_named"
            elif said is None:
                key = "known_missed"
            elif name is None:
                key = "known_unsure"
            else:
                key = "known_right" if name == speaker and speaker in known else "known_wrong"
        setattr(result, key, getattr(result, key) + tick)

    # Give each speaker the one label that holds most of their speech.
    taken: set[str] = set()
    owned: set[str] = set()
    ranked = sorted(((n, s, v) for s, c in shares.items() for v, n in c.items()), reverse=True)
    for count, said, speaker in ranked:
        if said not in taken and speaker not in owned:
            taken.add(said)
            owned.add(speaker)
            result.apart += count * tick
    return result
