---
name: speaker-identity
description: Work on how Hemi knows who is talking, including voice enrollment, voiceprints, speaker embeddings, matching thresholds, unknown voices and naming a speaker. Use when changing anything that sets or reads person_id.
---

# Speaker identity

The code is in `companion/src/hemi/identity/`. The accuracy test and its results are in `companion/evals/speakers/`. Read that folder's README before you change a limit.

## Rules

- A voiceprint is biometric data. Create one only for a person with active `Scope.VOICEPRINT` consent, and delete it when that consent ends. This is separate from `Scope.TRANSCRIPT`.
- An unknown voice stays unknown. Hemi describes it only inside the `VoiceTracker` of one conversation, and that object goes when the conversation ends. Do not save it to recognise the person next time. That is an unconsented voiceprint.
- Voiceprints stay on the owner's device, encrypted. They are never sent to a provider or to Claude.
- A wrong name is worse than no name. It stores words under someone else's consent and could let a stranger instruct Hemi. When unsure, leave `person_id` as `None`.

## How it works

1. `VoiceTracker.turns` describes the voice in a 1.5 second window, four times a second, with the CAM++ model. It then finds the likeliest path through the voices met so far, where changing voice has a cost. Windows that fit no voice are grouped, and a big enough group becomes a new voice.
2. Each conversation starts with the enrolled people's voiceprints as first guesses. A voice gets a name only from what was heard in this conversation: it must be close enough to one voiceprint and clearly ahead of the next.
3. Names given while people talk are early guesses. `people` goes over the whole conversation again when it ends and gives the settled name of every turn. Each turn has its own label so that each can be corrected alone.
4. Nothing is stored, credited or acted on before `ConversationEnded`.

Owner verification should be stricter than naming a guest, because the owner's voice carries authority. That is not built. Voices can be cloned, so outward actions still need a tap in the app.

## Changing a limit or a model

- Scores depend on the microphone, the room and the model, so do not copy a threshold from a paper or model card. `Limits` in `tracker.py` was tuned with `evals/speakers/run.py --split train`.
- Run `--split test` only to report a final number, and say so when you do. If its speakers guide a change, the number stops meaning anything.
- Report three things separately: how often a name is right, how much of known people's speech gets the right name, and how often an unknown person is given a name. Choose limits for few wrong names first.
- The README lists what was tried and did not help. Read it before you try again.
- Recordings of real people for evaluation need the same consent as any other, and they stay in `companion/data/`. The public test recordings are downloaded, never committed.
- Changing the embedding model invalidates every stored voiceprint. Each one records its model, and `VoiceTracker` refuses a mismatch, so plan for people to enroll again.
