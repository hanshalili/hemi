"""Check Hemi on real meetings from the AMI corpus (CC BY 4.0). See README.md in this folder.

    uv run python evals/speakers/meetings.py AMI_FOLDER [MINUTES ...]

Each of the four people is enrolled from their own headset in a later meeting, then Hemi listens
to an earlier meeting through one microphone. Give numbers of minutes to hear only the start of
each meeting. These meetings must never guide a change.
"""

import re
import sys
from concurrent.futures import ProcessPoolExecutor
from dataclasses import replace
from pathlib import Path

import numpy as np
from conversations import Conversation, Spoken, leveled, read
from run import listen

from hemi.audio import SAMPLE_RATE

MEETINGS = (("ES2002a", "ES2002b"), ("ES2004a", "ES2004b"))
MICROPHONES = (("Mix-Headset", "Headsets, mixed"), ("Array1-01", "One microphone on the table"))
ENROLLMENT_SECONDS = 30


def turns(folder: Path, meeting: str, agent: str) -> list[tuple[float, float]]:
    text = (folder / "segments" / f"{meeting}.{agent}.segments.xml").read_text("latin-1")
    found = re.findall(r'transcriber_start="([\d.]+)" transcriber_end="([\d.]+)"', text)
    return [(float(start), float(end)) for start, end in found]


def people(folder: Path, meeting: str) -> dict[str, tuple[int, str]]:
    """Each agent letter with its headset number and the person's corpus name."""
    text = (folder / "corpusResources" / "meetings.xml").read_text()
    block = text[text.index(f'observation="{meeting}"') :]
    found = re.findall(r'channel="(\d)" nxt_agent="(\w)"[^>]*global_name="(\w+)"', block)
    return {agent: (int(channel), name) for channel, agent, name in found[:4]}


def enrollment(folder: Path, meeting: str) -> dict[str, np.ndarray]:
    """About 30 seconds of each person, from stretches where nobody else is talking."""
    who = people(folder, meeting)
    voices: dict[str, np.ndarray] = {}
    for agent, (channel, name) in who.items():
        sound = read(folder / f"{meeting}.Headset-{channel}.wav")
        others = [t for other in who if other != agent for t in turns(folder, meeting, other)]
        parts: list[np.ndarray] = []
        for start, end in turns(folder, meeting, agent):
            shared = sum(max(0.0, min(end, b) - max(start, a)) for a, b in others)
            if end - start < 1.5 or shared > 0.1 * (end - start):
                continue
            parts.append(sound[int(start * SAMPLE_RATE) : int(end * SAMPLE_RATE)])
            if sum(len(p) for p in parts) >= ENROLLMENT_SECONDS * SAMPLE_RATE:
                break
        voices[name] = leveled(np.concatenate(parts))
    return voices


def job(args: tuple[Path, str, str, str, float | None]) -> str:
    folder, meeting, later, microphone, minutes = args
    who = people(folder, meeting)
    spoken = [
        Spoken(name, int(start * SAMPLE_RATE), int(end * SAMPLE_RATE))
        for agent, (_, name) in who.items()
        for start, end in turns(folder, meeting, agent)
    ]
    names = [name for _, name in who.values()]
    samples = read(folder / f"{meeting}.{microphone}.wav")
    if minutes is not None:
        samples = samples[: int(minutes * 60 * SAMPLE_RATE)]
        spoken = [
            replace(s, end=min(s.end, len(samples))) for s in spoken if s.start < len(samples)
        ]
    talk = Conversation(
        samples=samples,
        spoken=spoken,
        members=names,
        guest="",
        background=[],
        enrolled=names,
        room=microphone,
        noise="",
        enrollment=enrollment(folder, later),
    )
    _, final = listen(talk)
    known = final.known_right + final.known_unsure + final.known_wrong + final.known_missed
    return (
        f"| {meeting}{'' if minutes is None else f', first {minutes:g} minutes'} "
        f"| {dict(MICROPHONES)[microphone]} | {final.accuracy:.1%} "
        f"| {final.known_right / known:.1%} "
        f"| {(final.known_unsure + final.known_missed) / known:.1%} "
        f"| {final.known_wrong / known:.1%} |"
    )


def main() -> None:
    folder = Path(sys.argv[1])
    lengths = [float(m) for m in sys.argv[2:]] or [None]
    jobs = [
        (folder, a, b, microphone, minutes)
        for minutes in lengths
        for a, b in MEETINGS
        for microphone, _ in MICROPHONES
    ]
    with ProcessPoolExecutor(4) as pool:
        rows = list(pool.map(job, jobs))
    print("| Meeting | Microphone | Names that are right | Named right | Not sure | Wrong name |")
    print("|---|---|---|---|---|---|")
    print("\n".join(rows))


if __name__ == "__main__":
    main()
