"""Check that words survive quiet voices, background noise and a silent lead-in.

Uses sherpa-onnx's public recording of four read sentences:
https://github.com/k2-fsa/sherpa-onnx/releases/download/speaker-segmentation-models/1-two-speakers-en.wav
uv run python evals/listening/quiet_speech.py 1-two-speakers-en.wav
"""

import re
import sys
from datetime import UTC, datetime
from pathlib import Path

import numpy as np

from hemi.audio import CHUNK_SAMPLES, SAMPLE_RATE, Samples, recording
from hemi.local_speech import ParakeetTranscriber, SileroDetector

SENTENCES = {
    1.3: "pencil with black lead writes best",
    4.1: "the lamp shone with a steady green flame",
    9.1: "clothes and lodging are free to new men",
    11.9: "the glow deepened in the eyes of the sweet girl",
}
LEAD_IN_SECONDS = 5


def word_errors(expected: list[str], heard: list[str]) -> int:
    row = list(range(len(heard) + 1))
    for i, want in enumerate(expected, 1):
        previous, row[0] = row[0], i
        for j, got in enumerate(heard, 1):
            previous, row[j] = row[j], min(row[j] + 1, row[j - 1] + 1, previous + (want != got))
    return row[-1]


def transcribe(sound: Samples) -> str:
    segments: list[tuple[int, Samples]] = []
    for start in range(0, len(sound), CHUNK_SAMPLES):
        segments += detector.accept(sound[start : start + CHUNK_SAMPLES])
    segments += detector.finish()
    return " ".join(transcriber.transcribe(samples) for _, samples in segments)


detector, transcriber = SileroDetector(), ParakeetTranscriber()
speech = np.concatenate([c.samples for c in recording(Path(sys.argv[1]), datetime.now(UTC))])
random = np.random.default_rng(1)
for volume in (1.0, 0.3, 0.1):
    for noise in (0.0, 0.0015, 0.005):
        errors = words = 0
        for start, sentence in SENTENCES.items():
            clip = speech[int(start * SAMPLE_RATE) : int((start + 3) * SAMPLE_RATE)] * volume
            sound = np.concatenate([np.zeros(LEAD_IN_SECONDS * SAMPLE_RATE), clip])
            sound = (sound + random.normal(0, noise, len(sound))).astype(np.float32)
            heard = re.findall(r"[a-z']+", transcribe(sound).lower())
            errors += word_errors(sentence.split(), heard)
            words += len(sentence.split())
        print(f"volume {volume}, noise {noise}: {errors} of {words} words wrong")
