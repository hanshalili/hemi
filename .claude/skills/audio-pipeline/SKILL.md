---
name: audio-pipeline
description: Build or change how Hemi captures audio and turns it into text, including microphones, voice activity detection, streaming transcription, speech provider adapters, reconnects and latency. Use for any work between the microphone and an Utterance.
---

# Audio pipeline

The stage ends when it emits finished `Utterance` objects. Identity, storage and ranking come later, so keep them out of here.

## Shape

1. Capture 16 kHz mono PCM. The toy will send Opus over Bluetooth, decoded to the same format, so everything after capture is shared.
2. Skip silence on the device. It saves money and battery, and less audio leaves the room.
3. Stream to the speech provider through one adapter per provider. An adapter takes audio frames and yields our types.
4. Emit an utterance once its text is final. Interim text may drive the live view. It never reaches storage, triage or the agent.

## Things that go wrong

- **Speaker labels wobble in real time.** Soniox documents temporary speaker switches that settle as context arrives, and AssemblyAI marks turns under about one second as pending. Act on final results.
- **Sessions end.** Networks drop and providers cap session length. On reconnect, diarization labels start again, so "1" may be a different person. Give each provider session its own label namespace.
- **Overlap loses a speaker.** When two people talk at once, providers assign the words to one of them. Lower your trust in identity there.
- **Clocks drift.** Provider timestamps count from the start of the stream. Record the wall-clock start of each session and add the offset.
- **Buffers leak privacy.** Keep unsaved audio in memory with a fixed maximum length. Do not write temporary files or log transcript text.

## Before you choose or change a provider

Check current docs for price, streaming diarization, what the provider retains, and whether it trains on audio. Record the answer and date in `companion/docs/architecture.md`. A provider that retains or trains on audio by default is not acceptable.

## Done means

- A test replays a synthetic audio file or recorded provider events through the adapter, with a mid-stream disconnect.
- You measured the time from end of speech to final utterance, and you report the median and the 95th percentile.
