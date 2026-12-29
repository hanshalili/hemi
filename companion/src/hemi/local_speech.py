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
RELEASES = "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models"
PARAKEET = "sherpa-onnx-nemo-parakeet-tdt-0.6b-v2-int8"
PARAKEET_SHA256 = "32138e576b4f074155bb3c51f3a7c242c741948b5fce2c6e670cfbf43ccd4775"
SILERO = "silero_vad.onnx"
SILERO_SHA256 = "9e2449e1087496d8d4caba907f23e0bd3f78d91fa552479bb9c23ac09cbb1fd6"

END_OF_SPEECH_SECONDS = 0.5
"""A pause this long ends a segment. Shorter answers sooner but cuts sentences in half."""
MAX_SEGMENT_SECONDS = 20

# sherpa-onnx has no type information, so its objects are `Any` and stay inside this file.
_sherpa: Any = sherpa_onnx


class ModelError(Exception):
    """The speech models are not usable. The message is written for the owner."""


def _download(name: str, sha256: str, folder: Path) -> Path:
    # curl comes with macOS, uses its certificates and shows progress.
    target = folder / name
    command = ["curl", "--fail", "--location", "--progress-bar", "--output", str(target)]
    if subprocess.run([*command, f"{RELEASES}/{name}"], check=False).returncode != 0:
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
        config.silero_vad.min_silence_duration = END_OF_SPEECH_SECONDS
        config.silero_vad.max_speech_duration = MAX_SEGMENT_SECONDS
        self._vad = _sherpa.VoiceActivityDetector(config, buffer_size_in_seconds=60)

    def accept(self, samples: Samples) -> list[tuple[int, Samples]]:
        self._vad.accept_waveform(samples)
        return self._take()

    def current(self) -> Samples | None:
        if not self._vad.is_speech_detected():
            return None
        return np.asarray(self._vad.current_segment.samples, dtype=np.float32)

    def finish(self) -> list[tuple[int, Samples]]:
        self._vad.flush()
        segments = self._take()
        self._vad.reset()
        return segments

    def _take(self) -> list[tuple[int, Samples]]:
        segments: list[tuple[int, Samples]] = []
        while not self._vad.empty():
            front = self._vad.front
            segments.append((front.start, np.asarray(front.samples, dtype=np.float32)))
            self._vad.pop()
        return segments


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
