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
| Capture and transcription | Audio to finished `Utterance` objects | Not built |
| Speaker identity | Match a voice to an enrolled person, on the device | Not built |
| Consent | Decide what may be stored: `src/hemi/consent.py` | Rules built and tested |
| Triage | Classify and rank a conversation: `src/hemi/triage.py` | Ranking built and tested, classifier not built |
| Memory | Store, search and forget | Not built |
| Agent | Answer, suggest and act: `src/hemi/actions.py` | Permission rules built and tested, agent not built |

Until a voice is matched and consent is checked, words live only in memory.

## What Hemi keeps

| Data | Kept | Where |
| --- | --- | --- |
| Raw audio | Deleted within 24 hours, after a final transcription pass | Device |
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

**Soniox for live transcription, to be tested against our own audio.** It lists $0.12 an hour for real time, labels up to 15 speakers, and says it keeps neither real-time audio nor transcripts and does not train on them. It also says real-time speaker labels are less accurate than its file-based ones. Checked 2026-12-29. FluidAudio, which runs on Apple devices, is the fallback if audio must not leave the device.

**Voice matching runs locally.** Voiceprints are biometric data, so they should never reach a vendor. CAM++ is the first model to try. It is 29 MB and Apache-2.0.

**SQLite for memory.** One encrypted file on the owner's device, with full-text and vector search. Nothing to host, and easy to back up or destroy.

**Claude in two roles.** Haiku 5.5 describes each conversation segment ($0.10 per million input tokens, $0.50 output). Opus 5.6 answers and acts ($4 and $20). Opus 5.6 requires 30-day data retention at Anthropic, so what it is sent is not zero-retention. Opus 5.5 is the option if that has to change.

**Hemi runs the agent loop itself.** Anthropic's hosted Managed Agents would be less code, but they keep session history on a server until it is deleted, and approvals here depend on whose voice was heard.
