"""Measure how well Hemi knows who is talking. See README.md in this folder.

    uv run python evals/speakers/run.py VOICES_FOLDER --split train

Use `--split test` only to report a final number. Its 100 speakers must never guide a change.
"""

import argparse
from collections.abc import Iterable
from concurrent.futures import ProcessPoolExecutor
from datetime import UTC, datetime
from pathlib import Path

from conversations import Conversation, Voices, make
from score import Score, score

from hemi.audio import CHUNK_SAMPLES
from hemi.identity.tracker import VoiceTracker
from hemi.identity.voiceprint import SherpaEmbedder, Voiceprint
from hemi.local_speech import MODELS, VOICE_MODEL, SileroDetector, install_models
from hemi.speakers import SpeakerTurn, SpeechSegment

NOW = datetime(2027, 1, 4, 12, tzinfo=UTC)


def listen(talk: Conversation) -> tuple[Score, Score]:
    """Run Hemi on one conversation. Returns the score while live and the settled score."""
    embedder = SherpaEmbedder(MODELS / VOICE_MODEL)
    voiceprints = [
        Voiceprint(
            person_id=person,
            model=embedder.model,
            vector=tuple(float(x) for x in embedder.embed(samples)),
            enrolled_at=NOW,
        )
        for person, samples in talk.enrollment.items()
    ]
    tracker = VoiceTracker(embedder, voiceprints)
    detector = SileroDetector()
    segments = [
        segment
        for start in range(0, len(talk.samples), CHUNK_SAMPLES)
        for segment in detector.accept(talk.samples[start : start + CHUNK_SAMPLES])
    ]
    heard: list[tuple[int, SpeakerTurn]] = []
    for position, samples in segments + detector.finish():
        heard += [(position, turn) for turn in tracker.turns(SpeechSegment(samples, NOW))]
    live = {turn.diarization_label: turn.person_id for _, turn in heard}
    return score(talk, heard, live), score(talk, heard, tracker.people())


def job(args: tuple[Path, str, int, int]) -> tuple[int, str, Score, Score]:
    folder, split, size, seed = args
    talk = make(Voices(folder, split), size, seed)
    return size, talk.noise, *listen(talk)


def row(name: str, scores: Iterable[Score]) -> str:
    total = Score()
    for one in scores:
        total += one
    known = total.known_right + total.known_unsure + total.known_wrong + total.known_missed
    guest = total.guest_named + total.guest_unnamed
    return (
        f"| {name} | {total.accuracy:.1%} | {total.known_right / known:.1%} "
        f"| {(total.known_unsure + total.known_missed) / known:.1%} "
        f"| {total.known_wrong / known:.1%} | {total.guest_named / guest:.1%} |"
    )


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("voices", type=Path, help="the unpacked VOiCES devkit")
    parser.add_argument("--split", choices=("train", "test"), default="train")
    parser.add_argument("--each", type=int, default=24, help="conversations per group size")
    args = parser.parse_args()
    install_models(print)
    jobs = [(args.voices, args.split, size, seed) for size in (5, 7) for seed in range(args.each)]
    with ProcessPoolExecutor(4) as pool:
        results = list(pool.map(job, jobs))

    print("| Conversations | Names that are right | Known people: named right | not sure ", end="")
    print("| wrong name | Unknown guest given a name |\n|---|---|---|---|---|---|")
    print(row("All, while people talk", (live for *_, live, _ in results)))
    print(row("All, once the conversation ends", (final for *_, final in results)))
    for size in (5, 7):
        print(row(f"Groups of {size}", (f for s, _, _, f in results if s == size)))
    for noise, name in (("none", "Quiet"), ("babb", "Chatter"), ("musi", "Music"), ("tele", "TV")):
        print(row(f"{name} in the room", (f for _, n, _, f in results if n == noise)))


if __name__ == "__main__":
    main()
