"""Measure how well Hemi knows who is talking. See README.md in this folder.

    uv run python evals/speakers/run.py VOICES_FOLDER --split train

Use `--split test` only to report a final number. Its 100 speakers must never guide a change.
"""

import argparse
import json
import subprocess
import tempfile
from collections.abc import Iterable
from concurrent.futures import ProcessPoolExecutor
from datetime import UTC, datetime
from pathlib import Path

import numpy as np
from conversations import Conversation, Voices, make
from score import Score, score

from hemi.audio import CHUNK_SAMPLES, Samples
from hemi.identity.tracker import VoiceTracker
from hemi.identity.voiceprint import SherpaEmbedder, Voiceprint
from hemi.local_speech import MODELS, VOICE_MODEL, SileroDetector, install_models
from hemi.speakers import SpeakerTurn, SpeechSegment

NOW = datetime(2027, 1, 4, 12, tzinfo=UTC)


def segments_of(talk: Conversation) -> list[tuple[int, Samples]]:
    detector = SileroDetector()
    segments = [
        segment
        for start in range(0, len(talk.samples), CHUNK_SAMPLES)
        for segment in detector.accept(talk.samples[start : start + CHUNK_SAMPLES])
    ]
    return segments + detector.finish()


def listen_in_javascript(talk: Conversation) -> tuple[Score, Score]:
    """The same as `listen`, with the code the browser runs. Needs `npm install` in this folder."""
    here = Path(__file__).parent
    segments = segments_of(talk)
    with tempfile.TemporaryDirectory() as name:
        folder = Path(name)
        parts = [samples for _, samples in segments] + list(talk.enrollment.values())
        starts = np.cumsum([0] + [len(p) for p in parts]).tolist()
        places = [{"at": at, "length": len(p)} for at, p in zip(starts, parts, strict=False)]
        people = [
            {"name": person, **place}
            for person, place in zip(talk.enrollment, places[len(segments) :], strict=True)
        ]
        about = {
            "model": str(MODELS / VOICE_MODEL),
            "segments": places[: len(segments)],
            "enrollment": people,
        }
        (folder / "talk.json").write_text(json.dumps(about))
        (folder / "sound.f32").write_bytes(np.concatenate(parts).astype("<f4").tobytes())
        subprocess.run(["node", str(here / "browser.mjs"), name], check=True, cwd=here)
        answer = json.loads((folder / "answer.json").read_text())
    heard = [
        (segments[t["segment"]][0], SpeakerTurn(t["start"], t["end"], t["label"], t["person"]))
        for t in answer["turns"]
    ]
    live = {turn.diarization_label: turn.person_id for _, turn in heard}
    return score(talk, heard, live), score(talk, heard, answer["people"])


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
    heard: list[tuple[int, SpeakerTurn]] = []
    for position, samples in segments_of(talk):
        heard += [(position, turn) for turn in tracker.turns(SpeechSegment(samples, NOW))]
    live = {turn.diarization_label: turn.person_id for _, turn in heard}
    return score(talk, heard, live), score(talk, heard, tracker.people())


def job(args: tuple[Path, str, int, int, bool]) -> tuple[int, str, Score, Score]:
    folder, split, size, seed, javascript = args
    talk = make(Voices(folder, split), size, seed)
    return size, talk.noise, *(listen_in_javascript(talk) if javascript else listen(talk))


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
    parser.add_argument("--javascript", action="store_true", help="use the browser's voice code")
    args = parser.parse_args()
    install_models(print)
    jobs = [
        (args.voices, args.split, size, seed, args.javascript)
        for size in (5, 7)
        for seed in range(args.each)
    ]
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
