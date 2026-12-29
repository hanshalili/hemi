"""Measure how long after someone stops speaking their words are final.

Replays 16 kHz mono WAV files at the speed they were spoken:
uv run python evals/listening/latency.py conversation.wav
"""

import statistics
import sys
import time
from collections.abc import Iterator
from datetime import UTC, datetime
from pathlib import Path

from hemi.audio import Chunk, recording, seconds
from hemi.listening import Heard, listen
from hemi.local_speech import ParakeetTranscriber, SileroDetector
from hemi.speakers import UnknownSpeakers


def at_speaking_speed(path: Path) -> Iterator[Chunk]:
    for chunk in recording(path, datetime.now(UTC)):
        ready = chunk.started_at + seconds(len(chunk.samples))
        time.sleep(max(0.0, (ready - datetime.now(UTC)).total_seconds()))
        yield chunk


delays: list[float] = []
detector, transcriber = SileroDetector(), ParakeetTranscriber()
for name in sys.argv[1:]:
    for event in listen(at_speaking_speed(Path(name)), detector, transcriber, UnknownSpeakers):
        if isinstance(event, Heard):
            delays.append((datetime.now(UTC) - event.utterance.ended_at).total_seconds())
p95 = statistics.quantiles(delays, n=20, method="inclusive")[-1]
print(f"{len(delays)} utterances: median {statistics.median(delays):.2f}s, 95th {p95:.2f}s")
