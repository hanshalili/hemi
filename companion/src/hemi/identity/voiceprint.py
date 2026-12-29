"""Voiceprints: how a voice is described, and who may have one."""

from pathlib import Path
from typing import Any, Protocol

import numpy as np
import sherpa_onnx  # pyright: ignore[reportMissingTypeStubs]
from numpy.typing import NDArray
from pydantic import AwareDatetime

from hemi.audio import SAMPLE_RATE, Samples
from hemi.consent import ConsentLedger, Scope
from hemi.models import Model

MIN_ENROLLMENT_SECONDS = 10

type Embedding = NDArray[np.float32]

_sherpa: Any = sherpa_onnx


class EnrollmentError(Exception):
    """This voice cannot be enrolled. The message is written for the owner."""


class Embedder(Protocol):
    """Describes a voice as a unit vector. Two clips of one person point the same way."""

    @property
    def model(self) -> str: ...

    def embed(self, samples: Samples) -> Embedding: ...


class SherpaEmbedder:
    def __init__(self, model: Path) -> None:
        self.model = model.stem
        config = _sherpa.SpeakerEmbeddingExtractorConfig(model=str(model), num_threads=2)
        self._extractor = _sherpa.SpeakerEmbeddingExtractor(config)

    def embed(self, samples: Samples) -> Embedding:
        stream = self._extractor.create_stream()
        stream.accept_waveform(SAMPLE_RATE, samples)
        stream.input_finished()
        return unit(np.asarray(self._extractor.compute(stream), dtype=np.float32))


def unit(vector: NDArray[np.float32]) -> Embedding:
    length = float(np.linalg.norm(vector))
    if length == 0:
        raise ValueError("a voice cannot be described by an empty vector")
    return (vector / length).astype(np.float32)


class Voiceprint(Model):
    """Biometric data. Keep it on the device, encrypted, and delete it when consent ends."""

    person_id: str
    model: str
    """Prints from different models cannot be compared."""
    vector: tuple[float, ...]
    enrolled_at: AwareDatetime


def enroll(
    person_id: str,
    samples: Samples,
    embedder: Embedder,
    ledger: ConsentLedger,
    now: AwareDatetime,
) -> Voiceprint:
    """Describe one person's voice from a recording in which only they speak."""
    if not ledger.allows(person_id, Scope.VOICEPRINT, now):
        raise EnrollmentError("This person has not agreed to have their voice recognised.")
    if len(samples) < MIN_ENROLLMENT_SECONDS * SAMPLE_RATE:
        raise EnrollmentError(f"Hemi needs at least {MIN_ENROLLMENT_SECONDS} seconds of speech.")
    vector = tuple(float(x) for x in embedder.embed(samples))
    return Voiceprint(person_id=person_id, model=embedder.model, vector=vector, enrolled_at=now)
