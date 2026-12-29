"""Speech detection and transcription that run on this computer, using sherpa-onnx.

No sound and no words leave the device. The models are downloaded once, from the sherpa-onnx
project's GitHub releases, and checked against the hashes below.
"""

import hashlib
import subprocess
import tarfile
import tempfile
from collections.abc import Callable
from pathlib import Path
from typing import Any

import numpy as np
import sherpa_onnx  # pyright: ignore[reportMissingTypeStubs]

from hemi.audio import SAMPLE_RATE, Samples

MODELS = Path.home() / ".cache" / "hemi" / "models"
RELEASES = "https://github.com/k2-fsa/sherpa-onnx/releases/download"
PARAKEET = "sherpa-onnx-nemo-parakeet-tdt-0.6b-v2-int8"
PARAKEET_SHA256 = "32138e576b4f074155bb3c51f3a7c242c741948b5fce2c6e670cfbf43ccd4775"
VOICE_MODEL = "3dspeaker_speech_campplus_sv_en_voxceleb_16k.onnx"
"""CAM++ from 3D-Speaker, Apache-2.0. Tells voices apart. See `hemi.identity`."""
VOICE_MODEL_SHA256 = "98daf9bcf1c8abf3db374fec4c27a5eda7c58705bb3f180d057b085a72a88bb5"
SILERO = "silero_vad.onnx"
SILERO_SHA256 = "9e2449e1087496d8d4caba907f23e0bd3f78d91fa552479bb9c23ac09cbb1fd6"

END_OF_SPEECH_SECONDS = 0.5
"""A pause this long ends a segment. Shorter answers sooner but cuts sentences in half."""
MAX_SEGMENT_SECONDS = 20
SPEECH_THRESHOLD = 0.25
"""Silero's default of 0.5 missed whole quiet sentences. See docs/architecture.md."""
LEAD_IN_SAMPLES = SAMPLE_RATE * 4 // 5
"""Silero notices soft first words late, so each segment also gets the sound just before it."""

RECENT_SAMPLES = (MAX_SEGMENT_SECONDS + 10) * SAMPLE_RATE

# sherpa-onnx has no type information, so its objects are `Any` and stay inside this file.
_sherpa: Any = sherpa_onnx


class ModelError(Exception):
    """The speech models are not usable. The message is written for the owner."""


def _download(name: str, sha256: str, folder: Path, tag: str = "asr-models") -> Path:
    # curl comes with macOS, uses its certificates and shows progress.
    target = folder / name
    command = ["curl", "--fail", "--location", "--progress-bar", "--output", str(target)]
    if subprocess.run([*command, f"{RELEASES}/{tag}/{name}"], check=False).returncode != 0:
        raise ModelError("The speech models did not download. Check the internet and try again.")
    with target.open("rb") as file:
        if hashlib.file_digest(file, "sha256").hexdigest() != sha256:
            raise ModelError(f"{name} is not the file Hemi expects, so it was not installed.")
    return target


def install_models(say: Callable[[str], None], folder: Path = MODELS) -> None:
    """Download whatever is missing. A failed download leaves nothing half-installed."""
    folder.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=folder) as scratch_name:
        scratch = Path(scratch_name)
        if not (folder / SILERO).exists():
            _download(SILERO, SILERO_SHA256, scratch).rename(folder / SILERO)
        if not (folder / VOICE_MODEL).exists():
            # The project that publishes it spells the tag this way.
            tag = "speaker-recongition-models"
            _download(VOICE_MODEL, VOICE_MODEL_SHA256, scratch, tag).rename(folder / VOICE_MODEL)
        if not (folder / PARAKEET).exists():
            say("Downloading the speech model once (about 480 MB)...")
            archive = _download(f"{PARAKEET}.tar.bz2", PARAKEET_SHA256, scratch)
            say("Unpacking...")
            with tarfile.open(archive) as tar:
                tar.extractall(scratch, filter="data")
            (scratch / PARAKEET).rename(folder / PARAKEET)


class SileroDetector:
    def __init__(self, folder: Path = MODELS) -> None:
        config = _sherpa.VadModelConfig()
        config.sample_rate = SAMPLE_RATE
        config.silero_vad.model = str(folder / SILERO)
        config.silero_vad.threshold = SPEECH_THRESHOLD
        config.silero_vad.min_silence_duration = END_OF_SPEECH_SECONDS
        config.silero_vad.max_speech_duration = MAX_SEGMENT_SECONDS
        self._vad = _sherpa.VoiceActivityDetector(config, buffer_size_in_seconds=60)
        self._forget()

    def accept(self, samples: Samples) -> list[tuple[int, Samples]]:
        self._recent = np.concatenate([self._recent, samples])[-RECENT_SAMPLES:]
        self._accepted += len(samples)
        self._vad.accept_waveform(samples)
        return self._take()

    def speaking(self) -> bool:
        return bool(self._vad.is_speech_detected())

    def current(self) -> Samples:
        segment = self._vad.current_segment
        return self._with_lead_in(segment.start, segment.samples)[1]

    def finish(self) -> list[tuple[int, Samples]]:
        self._vad.flush()
        segments = self._take()
        self._vad.reset()
        self._forget()
        return segments

    def _forget(self) -> None:
        self._recent: Samples = np.empty(0, dtype=np.float32)
        self._accepted = 0
        self._last_end = 0

    def _take(self) -> list[tuple[int, Samples]]:
        segments: list[tuple[int, Samples]] = []
        while not self._vad.empty():
            front = self._vad.front
            segments.append(self._with_lead_in(front.start, front.samples))
            self._last_end = front.start + len(front.samples)
            self._vad.pop()
        return segments

    def _with_lead_in(self, start: int, speech: list[float]) -> tuple[int, Samples]:
        recent_start = self._accepted - len(self._recent)
        # Never reach into the previous segment, or its last word would be heard twice.
        first = max(start - LEAD_IN_SAMPLES, self._last_end, recent_start)
        lead_in = self._recent[first - recent_start : start - recent_start]
        return first, np.concatenate([lead_in, np.asarray(speech, dtype=np.float32)])


class ParakeetTranscriber:
    """NVIDIA Parakeet TDT 0.6B v2. English only, with punctuation. CC-BY-4.0."""

    def __init__(self, folder: Path = MODELS) -> None:
        model = folder / PARAKEET
        self._recognizer = _sherpa.OfflineRecognizer.from_transducer(
            encoder=str(model / "encoder.int8.onnx"),
            decoder=str(model / "decoder.int8.onnx"),
            joiner=str(model / "joiner.int8.onnx"),
            tokens=str(model / "tokens.txt"),
            model_type="nemo_transducer",
            num_threads=4,
        )

    def transcribe(self, samples: Samples) -> str:
        stream = self._recognizer.create_stream()
        stream.accept_waveform(SAMPLE_RATE, samples)
        self._recognizer.decode_stream(stream)
        text: str = stream.result.text
        return text.strip()
