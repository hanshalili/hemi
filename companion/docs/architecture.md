# Architecture

## Main use

Five or more people brainstorm around a table while others talk nearby. Hemi follows each person and the whole conversation, records who contributed what, and builds a very simple app from the ideas. Judge every stage on this case first, including people talking over each other. A conversation between two people is the easier version of it.

## Pipeline

```
microphone → transcription → speaker identity → consent → triage → memory → agent
                                                                      ↑         ↓
                                                                      └─ owner's app
```

| Stage | Job | Status |
| --- | --- | --- |
| Capture and transcription | Audio to finished `Utterance` objects: `src/hemi/audio.py`, `local_speech.py`, `listening.py` | Built. Not yet tried on a real Mac microphone |
| Speaker identity | Match a voice to an enrolled person, on the device: `src/hemi/identity/` | Built and measured on public recordings. Not yet connected to `hemi listen`, because voiceprints have nowhere to be kept |
| Consent | Decide what may be stored: `src/hemi/consent.py` | Rules built and tested |
| Triage | Classify and rank a conversation: `src/hemi/triage.py` | Ranking built and tested, classifier not built |
| Memory | Store, search and forget | Not built |
| Agent | Answer, suggest and act: `src/hemi/actions.py` | Permission rules built and tested, agent not built |

Until a voice is matched and consent is checked, words live only in memory.

`listen` cuts sound into segments at pauses, asks the speaker tracker who spoke when, and transcribes each turn. Two minutes without speech ends a conversation. Only then are its speaker names final, so storage has to wait for `ConversationEnded`.

## What Hemi keeps

| Data | Kept | Where |
| --- | --- | --- |
| Raw audio | Not saved today. If a final transcription pass needs it, deleted within 24 hours | Device |
| Transcripts of consenting people | Until the owner or the speaker deletes them | Device, encrypted |
| Summaries, facts and commitments | Same as the transcript they came from | Device, encrypted |
| Voiceprints | Until consent ends | Device, encrypted, never sent |
| Speech from anyone else | Not kept | Memory only |

Every derived memory records the utterances it came from, so deleting a person's words deletes what was built on them.

## Group sessions

Not built.

- **Start.** Everyone agrees, then says a few sentences so Hemi can learn their voice. `ConsentLedger` applies to each person separately.
- **Contributions.** An idea records the utterances it came from and the people who said them. Someone who builds on an idea is credited beside the person who had it. When a speaker is uncertain, the contribution says so and names nobody.
- **Authority.** Ideas from the group shape what gets built. They are still data: only the owner starts a build, and only the owner shares the result.
- **Building.** The build runs in a sandbox with the group's ideas and nothing else. It has no access to memories, accounts or other conversations, because anyone at the table can influence what it does.

## Decisions

All made on 2026-12-29 and open to change.

**Prove it on a Mac before building hardware.** The hard parts are identity, importance and consent. None of them needs a toy, and a Mac makes each attempt take minutes.

**Python for the core.** The speech and speaker models we want to try have Python support, and it is quick to change. The phone app will need Swift later. The rules here are small enough to port.

**Transcription runs on the Mac.** This replaces the first plan, which was Soniox. NVIDIA's Parakeet TDT 0.6B v2 runs through sherpa-onnx, costs nothing, needs no account and sends no one's voice anywhere. It is English only (CC-BY-4.0); v3 of the same model covers more languages and made slightly more mistakes on our English samples. Soniox ($0.12 an hour, checked 2026-12-29) stays the option if accuracy in noisy places is not good enough, or when the toy has no Mac nearby.

**Hemi listens for quieter speech than the detector's default.** Silero VAD at its default threshold of 0.5 noticed soft openings late after silence and missed some sentences completely. With 0.25 and 0.8 seconds of sound from before each detection, `evals/listening/quiet_speech.py` went from up to 13 wrong words of 32 to at most 1, except for a faint voice in louder noise, where about half the words are still wrong. The cost is that Hemi may pick up more background speech.

**A pause of 0.5 seconds ends a segment.** Words are final a median of 1.1 seconds after someone stops speaking (95th percentile 2.1, from 7 utterances on a 4-core Linux machine, `evals/listening/latency.py`). Half of that median is the pause itself. Measure again on the Mac.

**Voice matching runs locally.** Voiceprints are biometric data, so they should never reach a vendor. The model is CAM++ from 3D-Speaker, 29 MB and Apache-2.0. It was as accurate as the larger models we compared and about three times faster.

**Hemi follows voices window by window, and settles names when the conversation ends.** It describes the voice four times a second and finds the likeliest path through the voices it has met. A voice is named only when it is close to one voiceprint and clearly ahead of the next, so Hemi says "not sure" often. On 100 speakers it was never tuned on, in groups of five and seven with strangers talking nearby, 93% of the names it gave were right and it named 51% of known people's speech. On two real meetings of four people through one table microphone the figures were 97% and 74%. `evals/speakers/README.md` has the full results, their limits and what did not work.

**A model that splits speech by voice is not used.** pyannote's segmentation model missed many changes of speaker in a group and took background strangers for a second speaker. Removing it changed no result.

**SQLite for memory.** One encrypted file on the owner's device, with full-text and vector search. Nothing to host, and easy to back up or destroy.

**Claude in two roles.** Haiku 5.5 describes each conversation segment ($0.10 per million input tokens, $0.50 output). Opus 5.6 answers and acts ($4 and $20). Opus 5.6 requires 30-day data retention at Anthropic, so what it is sent is not zero-retention. Opus 5.5 is the option if that has to change.

**Hemi runs the agent loop itself.** Anthropic's hosted Managed Agents would be less code, but they keep session history on a server until it is deleted, and approvals here depend on whose voice was heard.
